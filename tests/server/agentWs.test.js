/**
 * KS Sentinel 2.0 — Phase 1 WebSocket Reverse Tunnel Integration Tests
 * Group 1 / P1-1
 */

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const WebSocket = require('ws');

const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { FileService } = require('../../server/src/fileService');
const { hashPassword } = require('../../server/src/security/authService');
const { signHmac } = require('../../server/src/security/agentAuth');
const { LocalSentinelAgent } = require('../../agent/src/agent');

function signWsHeaders(agentId, secret, override = {}) {
  const timestamp = override.timestamp || String(Date.now());
  const nonce = override.nonce || crypto.randomBytes(16).toString('hex');
  const signature = signHmac({
    secret,
    timestamp,
    nonce,
    method: 'GET',
    requestPath: override.requestPath || '/ws/agent',
    rawBody: ''
  });
  return {
    'X-Agent-Id': agentId,
    'X-Agent-Timestamp': timestamp,
    'X-Agent-Nonce': nonce,
    'X-Agent-Signature': signature
  };
}

async function createWsTestServer(options = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ws-test-'));
  const wsStore = new WorkspaceStore(path.join(tmpDir, 'workspaces.json'));
  const projStore = new ProjectStore(path.join(tmpDir, 'projects.json'), wsStore);
  const registry = new GatewayAgentRegistry();
  const fileService = new FileService(registry, wsStore, projStore);
  const agentSecret = options.agentSecret !== undefined ? options.agentSecret : 'phase1-ws-shared-secret-32chars!!';

  const app = createApp({
    workspaceStore: wsStore,
    projectStore: projStore,
    agentRegistry: registry,
    fileService,
    auditLogPath: path.join(tmpDir, 'audit.log'),
    trustProxy: options.trustProxy ?? false,
    authConfig: {
      username: 'operator',
      passwordHash: hashPassword('ws-op-pass-01')
    },
    agentAuthConfig: {
      agentSecret,
      allowedAgentIds: options.allowedAgentIds ?? 'ws-agent-01,ws-agent-02'
    },
    rateLimit: { apiMax: 1000, loginMax: 100, fileMax: 1000 }
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const wsUrl = `ws://127.0.0.1:${port}/ws/agent`;

  const agentWsServer = app.attachWebSocket(server, {
    nodeEnv: options.nodeEnv ?? 'development',
    capabilityTimeoutMs: options.capabilityTimeoutMs ?? 2000,
    pingIntervalMs: options.pingIntervalMs ?? 15000,
    maxPendingRequests: options.maxPendingRequests ?? 64
  });

  async function login() {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: 'ws-op-pass-01' })
    });
    assert.equal(res.status, 200);
    return res.headers.get('set-cookie').split(';')[0];
  }

  async function cleanup() {
    await agentWsServer.close();
    app.locals.authService.destroy();
    app.locals.agentAuthService.destroy();
    await new Promise((r) => server.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { app, server, agentWsServer, registry, wsStore, projStore, baseUrl, wsUrl, agentSecret, login, cleanup };
}

function connectRawWs(url, headers = {}) {
  return new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.once('open', () => resolve({ ok: true, ws }));
    ws.once('unexpected-response', (_req, res) => {
      resolve({ ok: false, statusCode: res.statusCode });
    });
    ws.once('error', (err) => {
      resolve({ ok: false, error: err });
    });
  });
}

test('Phase 1 Group 1: Authenticated Reverse WebSocket Tunnel', async (t) => {
  await t.test('Rejects unauthorized, malformed, replayed, wrong-path, unconfigured, and non-TLS prod upgrades', async () => {
    const srv = await createWsTestServer();
    try {
      // Missing auth headers -> 401
      const noAuth = await connectRawWs(srv.wsUrl);
      assert.equal(noAuth.ok, false);
      assert.equal(noAuth.statusCode, 401);

      // Invalid signature -> 401
      const badSig = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-01', 'wrong-secret'));
      assert.equal(badSig.ok, false);
      assert.equal(badSig.statusCode, 401);

      // Expired timestamp -> 401
      const expired = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-01', srv.agentSecret, {
        timestamp: String(Date.now() - 120000)
      }));
      assert.equal(expired.ok, false);
      assert.equal(expired.statusCode, 401);

      // Disallowed agentId -> 403
      const disallowed = await connectRawWs(srv.wsUrl, signWsHeaders('rogue-agent', srv.agentSecret));
      assert.equal(disallowed.ok, false);
      assert.equal(disallowed.statusCode, 403);

      // Wrong upgrade path -> 404
      const wrongPath = await connectRawWs(
        srv.wsUrl.replace('/ws/agent', '/ws/other'),
        signWsHeaders('ws-agent-01', srv.agentSecret)
      );
      assert.equal(wrongPath.ok, false);
      assert.equal(wrongPath.statusCode, 404);

      // Replay nonce -> first succeeds, second rejected with 401
      const replayHeaders = signWsHeaders('ws-agent-01', srv.agentSecret);
      const first = await connectRawWs(srv.wsUrl, replayHeaders);
      assert.equal(first.ok, true);
      first.ws.close();
      await new Promise((r) => setTimeout(r, 40));

      const replay = await connectRawWs(srv.wsUrl, replayHeaders);
      assert.equal(replay.ok, false);
      assert.equal(replay.statusCode, 401);
    } finally {
      await srv.cleanup();
    }

    // Unconfigured AGENT_SECRET -> 503
    const unconf = await createWsTestServer({ agentSecret: null });
    try {
      const r = await connectRawWs(unconf.wsUrl, signWsHeaders('ws-agent-01', 'anything'));
      assert.equal(r.ok, false);
      assert.equal(r.statusCode, 503);
    } finally {
      await unconf.cleanup();
    }

    // Production without TLS / trusted HTTPS -> 426
    const prod = await createWsTestServer({ nodeEnv: 'production', trustProxy: false });
    try {
      const r = await connectRawWs(prod.wsUrl, {
        ...signWsHeaders('ws-agent-01', prod.agentSecret),
        'X-Forwarded-Proto': 'https'
      });
      assert.equal(r.ok, false);
      assert.equal(r.statusCode, 426);
    } finally {
      await prod.cleanup();
    }
  });

  await t.test('Enforces 409 slot lock for competing agent and guards against stale-socket close races', async () => {
    const srv = await createWsTestServer();
    try {
      const c1 = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-01', srv.agentSecret));
      assert.equal(c1.ok, true);
      const connId1 = srv.registry.getActiveWebSocketConnectionId();
      assert.ok(connId1);

      // Different agent cannot open WebSocket while ws-agent-01 holds slot -> 409
      const c2 = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-02', srv.agentSecret));
      assert.equal(c2.ok, false);
      assert.equal(c2.statusCode, 409);

      // Same agent reconnecting replaces c1 with a new connectionId; late close on c1 must not clear c3
      const c3 = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-01', srv.agentSecret));
      assert.equal(c3.ok, true);
      const connId3 = srv.registry.getActiveWebSocketConnectionId();
      assert.notEqual(connId3, connId1);

      await new Promise((r) => setTimeout(r, 60));
      assert.equal(srv.registry.getActiveWebSocketConnectionId(), connId3);
      c3.ws.close();
      await new Promise((r) => setTimeout(r, 40));
    } finally {
      await srv.cleanup();
    }
  });

  await t.test('E2E File Manager capabilities over WebSocket with HTTP fallback disabled (ALLOW_AGENT_HTTP_ENDPOINTS=false)', async () => {
    const prevAllowHttp = process.env.ALLOW_AGENT_HTTP_ENDPOINTS;
    process.env.ALLOW_AGENT_HTTP_ENDPOINTS = 'false';

    const srv = await createWsTestServer();
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ws-files-'));
    fs.mkdirSync(path.join(wsRoot, 'server', 'src', 'security'), { recursive: true });
    fs.writeFileSync(path.join(wsRoot, 'README.md'), '# WS Tunnel Verified\nLine 2');
    fs.writeFileSync(path.join(wsRoot, 'server', 'src', 'security', 'authService.js'), '// visible');
    fs.writeFileSync(path.join(wsRoot, '.env'), 'SECRET=blocked');
    fs.writeFileSync(path.join(wsRoot, '.envrc'), 'export SECRET=blocked');

    const agent = new LocalSentinelAgent({
      gatewayUrl: srv.baseUrl,
      agentId: 'ws-agent-01',
      agentSecret: srv.agentSecret,
      allowedWorkspaceRoots: [wsRoot],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      heartbeatIntervalMs: 60000
    });

    try {
      const ws = srv.wsStore.createWorkspace({
        name: 'WS Tunnel Workspace',
        rootPath: wsRoot,
        agentId: 'ws-agent-01'
      });

      await agent.start();
      assert.equal(agent.wsClient.isConnected(), true);
      assert.equal(agent.capabilityServer.endpoint, null);

      const status = srv.registry.getStatus();
      assert.equal(status.connected, true);
      assert.equal(status.transport, 'websocket');

      const cookie = await srv.login();

      // Concurrent capability calls (list, stat, read) multiplexed over single WebSocket
      const [listRes, secListRes, statRes, readRes, envRes, envrcRes] = await Promise.all([
        fetch(`${srv.baseUrl}/api/files/list?workspaceId=${ws.id}`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/list?workspaceId=${ws.id}&subPath=server/src/security`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/stat?workspaceId=${ws.id}&filePath=README.md`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/content?workspaceId=${ws.id}&filePath=README.md`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/content?workspaceId=${ws.id}&filePath=.env`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/content?workspaceId=${ws.id}&filePath=.envrc`, { headers: { Cookie: cookie } })
      ]);

      assert.equal(listRes.status, 200);
      const listData = await listRes.json();
      assert.ok(listData.items.some((i) => i.name === 'README.md'));
      assert.equal(listData.items.some((i) => i.name === '.env'), false);
      assert.equal(listData.items.some((i) => i.name === '.envrc'), false);

      assert.equal(secListRes.status, 200);
      const secListData = await secListRes.json();
      assert.ok(secListData.items.some((i) => i.name === 'authService.js'));

      assert.equal(statRes.status, 200);
      assert.equal((await statRes.json()).name, 'README.md');

      assert.equal(readRes.status, 200);
      assert.ok((await readRes.json()).content.includes('WS Tunnel Verified'));

      assert.equal(envRes.status, 403);
      assert.equal(envrcRes.status, 403);

      // Simulate abrupt WS socket disconnect when HTTP fallback is disabled -> fails closed
      agent.wsClient.ws.terminate();
      await new Promise((r) => setTimeout(r, 60));

      const afterDropRes = await fetch(`${srv.baseUrl}/api/files/list?workspaceId=${ws.id}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(afterDropRes.status, 409);
    } finally {
      await agent.stop('Test complete');
      await srv.cleanup();
      fs.rmSync(wsRoot, { recursive: true, force: true });
      if (prevAllowHttp === undefined) {
        delete process.env.ALLOW_AGENT_HTTP_ENDPOINTS;
      } else {
        process.env.ALLOW_AGENT_HTTP_ENDPOINTS = prevAllowHttp;
      }
    }
  });

  await t.test('Request correlation, UUID requestIds, timeout cleanup (504), and mid-flight disconnect rejection', async () => {
    const srv = await createWsTestServer({ capabilityTimeoutMs: 250 });
    try {
      const seenRequestIds = [];
      const conn = await connectRawWs(srv.wsUrl, signWsHeaders('ws-agent-01', srv.agentSecret));
      assert.equal(conn.ok, true);

      srv.registry.registerAgent({
        agentId: 'ws-agent-01',
        protocolVersion: '1.0',
        capabilities: [{ id: 'workspace.file.list', enabled: true }]
      });

      let mode = 'normal';
      conn.ws.on('message', (raw) => {
        const req = JSON.parse(raw.toString('utf8'));
        seenRequestIds.push(req.requestId);
        if (mode === 'spoof-then-real') {
          // Send malformed / mismatched requestId first (must be ignored safely)
          conn.ws.send(JSON.stringify({
            type: 'capability.response',
            requestId: crypto.randomUUID(),
            success: true,
            data: { items: ['wrong'] }
          }));
          conn.ws.send(JSON.stringify({
            type: 'capability.response',
            requestId: req.requestId,
            success: true,
            data: { items: ['matched'] }
          }));
        } else if (mode === 'hang') {
          // Do not respond to test timeout
        } else if (mode === 'drop') {
          conn.ws.close(1011, 'Drop in-flight');
        }
      });

      mode = 'spoof-then-real';
      const out = await srv.registry.executeCapability('workspace.file.list', { rootPath: 'ignored' });
      assert.deepEqual(out, { items: ['matched'] });
      assert.match(seenRequestIds[0], /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

      // Timeout returns 504 and clears pending map
      mode = 'hang';
      await assert.rejects(
        () => srv.registry.executeCapability('workspace.file.list', { rootPath: 'ignored' }),
        (err) => err.status === 504 && err.code === 'AGENT_TIMEOUT'
      );
      assert.equal(srv.agentWsServer.getPendingCount(), 0);

      // Mid-flight socket drop rejects pending promise immediately and clears map
      mode = 'drop';
      await assert.rejects(
        () => srv.registry.executeCapability('workspace.file.list', { rootPath: 'ignored' }),
        (err) => err.status === 502 && err.code === 'AGENT_DISCONNECTED'
      );
      assert.equal(srv.agentWsServer.getPendingCount(), 0);
    } finally {
      await srv.cleanup();
    }
  });

  await t.test('Ping/pong liveness terminates unresponsive socket and trusted-proxy production upgrade works', async () => {
    // Trusted proxy (TRUST_PROXY=1) accepts X-Forwarded-Proto: https in production mode
    const prodProxied = await createWsTestServer({
      nodeEnv: 'production',
      trustProxy: 1,
      pingIntervalMs: 220
    });
    try {
      const upgraded = await connectRawWs(prodProxied.wsUrl, {
        ...signWsHeaders('ws-agent-01', prodProxied.agentSecret),
        'X-Forwarded-Proto': 'https'
      });
      assert.equal(upgraded.ok, true);
      assert.ok(prodProxied.registry.getActiveWebSocketConnectionId());

      // Override client pong so client appears unresponsive -> ping watchdog terminates socket
      upgraded.ws.pong = () => {};
      const closedPromise = new Promise((resolve) => upgraded.ws.once('close', resolve));
      await closedPromise;
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(prodProxied.registry.getActiveWebSocketConnectionId(), null);
    } finally {
      await prodProxied.cleanup();
    }
  });

  await t.test('P2-1: Async large-directory listing over WebSocket stays responsive to ping/pong and concurrent reads', async () => {
    const srv = await createWsTestServer({ pingIntervalMs: 120 });
    const largeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ws-large-'));
    const largeDir = path.join(largeRoot, 'large_dir');
    fs.mkdirSync(largeDir, { recursive: true });
    for (let i = 0; i < 650; i++) {
      fs.writeFileSync(path.join(largeDir, `mod_${String(i).padStart(4, '0')}.js`), `// ${i}`);
    }
    fs.writeFileSync(path.join(largeRoot, 'concurrent.txt'), 'concurrent-payload');

    const agent = new LocalSentinelAgent({
      gatewayUrl: srv.baseUrl,
      agentId: 'ws-agent-01',
      agentSecret: srv.agentSecret,
      allowedWorkspaceRoots: [largeRoot],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      heartbeatIntervalMs: 60000
    });

    try {
      const ws = srv.wsStore.createWorkspace({
        name: 'Large Dir WS',
        rootPath: largeRoot,
        agentId: 'ws-agent-01'
      });
      await agent.start();
      const cookie = await srv.login();

      const [largeRes, smallRes, statRes] = await Promise.all([
        fetch(`${srv.baseUrl}/api/files/list?workspaceId=${ws.id}&subPath=large_dir`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/content?workspaceId=${ws.id}&filePath=concurrent.txt`, { headers: { Cookie: cookie } }),
        fetch(`${srv.baseUrl}/api/files/stat?workspaceId=${ws.id}&filePath=concurrent.txt`, { headers: { Cookie: cookie } })
      ]);

      assert.equal(largeRes.status, 200);
      assert.equal(smallRes.status, 200);
      assert.equal(statRes.status, 200);

      const largeJson = await largeRes.json();
      assert.equal(largeJson.total, 650);
      assert.equal(largeJson.truncated, true);
      assert.equal(largeJson.items.length, 100);
      assert.equal((await smallRes.json()).content, 'concurrent-payload');

      // Ensure WebSocket remained healthy across ping interval during/after async operations
      await new Promise((r) => setTimeout(r, 180));
      assert.equal(agent.wsClient.isConnected(), true);
      assert.ok(srv.registry.getActiveWebSocketConnectionId());
    } finally {
      await agent.stop('Cleanup large WS test');
      await srv.cleanup();
      fs.rmSync(largeRoot, { recursive: true, force: true });
    }
  });
});
