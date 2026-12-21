/**
 * KS Sentinel 2.0 — Multi-Machine Identity, Enrollment, Revocation & Routing Tests
 * Phase 4 / P4-3
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { AgentCredentialStore } = require('../../server/src/security/agentCredentialStore');
const { hashPassword } = require('../../server/src/security/authService');
const { LocalSentinelAgent } = require('../../agent/src/agent');
const { AgentHmacAuth } = require('../../agent/src/security/hmacAuth');

describe('Phase 4 / P4-3: Multi-Machine Identity, Enrollment, Revocation & Routing', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn();
    }
  });

  function makeMultiAgentGateway({ agentCredentials = null, masterKey = 'master-sealing-key-32chars-minimum!', nodeEnv = 'development' } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-p43-test-'));
    const wsStore = new WorkspaceStore(path.join(dir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(dir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();
    const agentStoragePath = path.join(dir, 'agents.json');
    const credentialStore = new AgentCredentialStore({
      storagePath: agentStoragePath,
      agentCredentials,
      masterKey,
      nodeEnv
    });
    const password = 'multi-agent-operator-pass';
    const app = createApp({
      workspaceStore: wsStore,
      projectStore: projStore,
      agentRegistry: registry,
      agentCredentialStore: credentialStore,
      agentAuthConfig: { agentCredentials, masterKey },
      policyStoragePath: path.join(dir, 'policies.json'),
      auditLogPath: path.join(dir, 'audit.log'),
      authConfig: { username: 'operator', passwordHash: hashPassword(password) }
    });
    return { dir, wsStore, projStore, registry, credentialStore, agentStoragePath, password, app };
  }

  it('seals enrolled agent secrets at rest on disk (AES-256-GCM) and fails closed in production without AGENT_MASTER_KEY', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-cred-store-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));

    const storeNoKey = new AgentCredentialStore({
      storagePath: path.join(dir, 'prod-agents.json'),
      masterKey: null,
      nodeEnv: 'production'
    });
    assert.throws(
      () => storeNoKey.enrollAgent({ agentId: 'prod-box-01' }),
      (err) => err.status === 503 && err.code === 'ENROLLMENT_MASTER_KEY_REQUIRED'
    );

    const storePath = path.join(dir, 'agents.json');
    const store = new AgentCredentialStore({
      storagePath: storePath,
      masterKey: 'strong-master-sealing-key-32bytes!',
      nodeEnv: 'production'
    });
    const enrolled = store.enrollAgent({ agentId: 'desktop-01', agentName: 'My Desktop', issuedBy: 'operator' });
    assert.equal(enrolled.agent.agentId, 'desktop-01');
    assert.equal(enrolled.agent.status, 'ACTIVE');
    assert.ok(enrolled.agentSecret && enrolled.agentSecret.length >= 32);

    // Disk file must NOT contain plaintext secret
    const rawDisk = fs.readFileSync(storePath, 'utf8');
    assert.equal(rawDisk.includes(enrolled.agentSecret), false);

    // Reloaded store with same masterKey unseals cleanly
    const reloaded = new AgentCredentialStore({
      storagePath: storePath,
      masterKey: 'strong-master-sealing-key-32bytes!',
      nodeEnv: 'production'
    });
    assert.equal(reloaded.getSecretForAgent('desktop-01'), enrolled.agentSecret);

    // Duplicate active enrollment rejected with 409
    assert.throws(
      () => reloaded.enrollAgent({ agentId: 'desktop-01' }),
      (err) => err.status === 409 && err.code === 'AGENT_ALREADY_ENROLLED'
    );
  });

  it('connects multiple agents concurrently with distinct secrets, routes workspaces strictly to bound agentId, and enforces immediate revocation', async () => {
    const secret1 = 'agent-one-unique-secret-32chars!!';
    const secret2 = 'agent-two-unique-secret-32chars!!';
    const ctx = makeMultiAgentGateway({
      agentCredentials: {
        'desktop-01': secret1,
        'laptop-02': secret2
      }
    });

    const server = ctx.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;
    const wsServer = ctx.app.attachWebSocket(server, { nodeEnv: 'development' });

    const root1 = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-root-d1-'));
    const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-root-l2-'));
    fs.writeFileSync(path.join(root1, 'desktop.txt'), 'DESKTOP_HOST_DATA', 'utf8');
    fs.writeFileSync(path.join(root2, 'laptop.txt'), 'LAPTOP_HOST_DATA', 'utf8');

    const agent1 = new LocalSentinelAgent({
      gatewayUrl: baseUrl,
      agentId: 'desktop-01',
      agentName: 'Desktop Host',
      agentSecret: secret1,
      allowedWorkspaceRoots: [root1],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      heartbeatIntervalMs: 60000
    });
    const agent2 = new LocalSentinelAgent({
      gatewayUrl: baseUrl,
      agentId: 'laptop-02',
      agentName: 'Laptop Host',
      agentSecret: secret2,
      allowedWorkspaceRoots: [root2],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      heartbeatIntervalMs: 60000
    });

    cleanups.push(async () => {
      await agent1.stop('Cleanup');
      await agent2.stop('Cleanup');
      await wsServer.close();
      if (ctx.app.locals.authService) ctx.app.locals.authService.destroy();
      if (ctx.app.locals.agentAuthService) ctx.app.locals.agentAuthService.destroy();
      await new Promise((r) => server.close(r));
      fs.rmSync(root1, { recursive: true, force: true });
      fs.rmSync(root2, { recursive: true, force: true });
      fs.rmSync(ctx.dir, { recursive: true, force: true });
    });

    // Cross-agent secret mismatch fails authentication (laptop-02 trying desktop-01's secret)
    const rogueAgent = new LocalSentinelAgent({
      gatewayUrl: baseUrl,
      agentId: 'laptop-02',
      agentSecret: secret1,
      allowedWorkspaceRoots: [root2],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      heartbeatIntervalMs: 60000
    });
    await rogueAgent.start();
    assert.equal(rogueAgent.wsClient.isConnected(), false);
    assert.equal(rogueAgent.transport.isConnected(), false);
    await rogueAgent.stop('Cleanup');

    // Start both legitimate agents concurrently over WebSocket
    await agent1.start();
    await agent2.start();
    assert.equal(agent1.wsClient.isConnected(), true);
    assert.equal(agent2.wsClient.isConnected(), true);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: ctx.password })
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    // GET /api/machines lists both connected machines
    const machinesRes = await fetch(`${baseUrl}/api/machines`, { headers: { Cookie: cookie } });
    assert.equal(machinesRes.status, 200);
    const machinesData = await machinesRes.json();
    assert.equal(machinesData.multiAgentEnabled, true);
    const d1 = machinesData.machines.find((m) => m.agentId === 'desktop-01');
    const l2 = machinesData.machines.find((m) => m.agentId === 'laptop-02');
    assert.equal(d1.connected, true);
    assert.equal(l2.connected, true);

    // Per-machine telemetry endpoint works
    const l2InfoRes = await fetch(`${baseUrl}/api/machines/laptop-02/info`, { headers: { Cookie: cookie } });
    assert.equal(l2InfoRes.status, 200);
    assert.equal((await l2InfoRes.json()).agent.agentId, 'laptop-02');

    // Workspaces route strictly to their bound agentId
    const ws1 = ctx.wsStore.createWorkspace({ name: 'Desktop WS', rootPath: root1, agentId: 'desktop-01' });
    const ws2 = ctx.wsStore.createWorkspace({ name: 'Laptop WS', rootPath: root2, agentId: 'laptop-02' });
    const wsOffline = ctx.wsStore.createWorkspace({ name: 'Offline Server WS', rootPath: root1, agentId: 'home-server-03' });

    const r1 = await fetch(`${baseUrl}/api/files/content?workspaceId=${ws1.id}&filePath=desktop.txt`, { headers: { Cookie: cookie } });
    assert.equal(r1.status, 200);
    assert.equal((await r1.json()).content, 'DESKTOP_HOST_DATA');

    const r2 = await fetch(`${baseUrl}/api/files/content?workspaceId=${ws2.id}&filePath=laptop.txt`, { headers: { Cookie: cookie } });
    assert.equal(r2.status, 200);
    assert.equal((await r2.json()).content, 'LAPTOP_HOST_DATA');

    // Offline target agent fails closed (409) instead of misrouting to another live machine
    const rOffline = await fetch(`${baseUrl}/api/files/list?workspaceId=${wsOffline.id}`, { headers: { Cookie: cookie } });
    assert.equal(rOffline.status, 409);

    // Unbound workspace with 2+ agents connected rejects ambiguously (409)
    const wsUnbound = ctx.wsStore.createWorkspace({ name: 'Unbound WS', rootPath: root1 });
    const rAmbiguous = await fetch(`${baseUrl}/api/files/list?workspaceId=${wsUnbound.id}`, { headers: { Cookie: cookie } });
    assert.equal(rAmbiguous.status, 409);

    // Enroll a 3rd dynamic machine via step-up API
    const enrollNoPass = await fetch(`${baseUrl}/api/machines/enroll`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'build-box-03', agentName: 'Build Box' })
    });
    assert.equal(enrollNoPass.status, 401);

    const enrollOk = await fetch(`${baseUrl}/api/machines/enroll`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: 'build-box-03', agentName: 'Build Box', stepUpPassword: ctx.password })
    });
    assert.equal(enrollOk.status, 201);
    const enrolledBody = await enrollOk.json();
    assert.ok(enrolledBody.agentSecret);

    // Ensure GET /api/machines never leaks agentSecret
    const machinesAfterEnroll = await fetch(`${baseUrl}/api/machines`, { headers: { Cookie: cookie } });
    assert.equal((await machinesAfterEnroll.text()).includes(enrolledBody.agentSecret), false);

    // Revoke laptop-02: immediately drops WS connection and blocks routing & reconnects
    const revokeRes = await fetch(`${baseUrl}/api/machines/laptop-02/revoke`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Lost laptop', stepUpPassword: ctx.password })
    });
    assert.equal(revokeRes.status, 200);
    assert.equal((await revokeRes.json()).agent.status, 'REVOKED');

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(agent2.wsClient.isConnected(), false);

    const rAfterRevoke = await fetch(`${baseUrl}/api/files/list?workspaceId=${ws2.id}`, { headers: { Cookie: cookie } });
    assert.equal(rAfterRevoke.status, 403);

    // Revoked agent cannot reconnect over WS or HTTP register
    const reWs = await agent2.wsClient.connect();
    assert.equal(reWs, false);
    const hmac2 = new AgentHmacAuth(secret2);
    const regBody = JSON.stringify({ agentId: 'laptop-02', protocolVersion: '1.0', capabilities: [] });
    const reRegRes = await fetch(`${baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...hmac2.signAgentRequest({ agentId: 'laptop-02', method: 'POST', requestPath: '/api/agent/register', rawBody: regBody })
      },
      body: regBody
    });
    hmac2.destroy();
    assert.equal(reRegRes.status, 403);
    assert.equal((await reRegRes.json()).code, 'AGENT_REVOKED');

    // desktop-01 remains unaffected and operational
    const r1StillOk = await fetch(`${baseUrl}/api/files/content?workspaceId=${ws1.id}&filePath=desktop.txt`, { headers: { Cookie: cookie } });
    assert.equal(r1StillOk.status, 200);
  });
});
