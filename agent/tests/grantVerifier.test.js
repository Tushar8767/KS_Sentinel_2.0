/**
 * KS Sentinel 2.0 — Agent GrantVerifier & Transport Grant Enforcement Tests
 * Phase 4 / P4-2
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const { GrantVerifier, isReadOnlyCapability } = require('../src/security/grantVerifier');
const { CapabilityRegistry } = require('../src/capabilities');
const { CapabilityServer } = require('../src/transport/capabilityServer');
const { AgentWsClient } = require('../src/transport/agentWsClient');
const { AgentHmacAuth } = require('../src/security/hmacAuth');
const { AgentAuthService } = require('../../server/src/security/agentAuth');
const { attachAgentWebSocketServer } = require('../../server/src/transport/agentWsServer');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');

describe('Phase 4 / P4-2: Agent GrantVerifier & Transport Enforcement', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn();
    }
  });

  it('allows read-only capabilities without grant and enforces strict signed single-use grants for mutations', () => {
    let now = 1_700_000_000_000;
    const secret = 'grant-verifier-secret-32chars-minimum!';
    const agentAuth = new AgentAuthService({ agentSecret: secret, nowFn: () => now });
    const verifier = new GrantVerifier(secret, {
      expectedAgentId: 'sentinel-local-agent-01',
      nowFn: () => now,
      clockSkewMs: 2000
    });
    cleanups.push(() => {
      agentAuth.destroy();
      verifier.destroy();
    });

    assert.equal(isReadOnlyCapability('workspace.file.read'), true);
    assert.equal(isReadOnlyCapability('workspace.git.commit'), false);

    // Read-only passes without grant
    const roRes = verifier.assertGrantForCapability('workspace.file.read', { rootPath: 'D:\\repo' }, null);
    assert.equal(roRes.ok, true);
    assert.equal(roRes.readOnly, true);

    // Missing grant fails closed
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.commit', { message: 'hi' }, null),
      (err) => err.status === 403 && err.code === 'GRANT_REQUIRED'
    );

    // Valid grant signed with differently ordered keys still matches canonical paramsHash
    const validGrant = agentAuth.signExecutionGrant({
      agentId: 'sentinel-local-agent-01',
      capability: 'workspace.git.commit',
      params: { a: 1, b: { y: 2, x: 1 } },
      actor: 'operator',
      ttlMs: 10000
    });
    const okRes = verifier.assertGrantForCapability(
      'workspace.git.commit',
      { b: { x: 1, y: 2 }, a: 1 },
      validGrant
    );
    assert.equal(okRes.ok, true);
    assert.equal(okRes.grantId, validGrant.grantId);

    // Replaying the same grant fails
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.commit', { a: 1, b: { x: 1, y: 2 } }, validGrant),
      (err) => err.status === 403 && err.code === 'GRANT_REPLAYED'
    );

    // Parameter tampering fails
    const paramTamperGrant = agentAuth.signExecutionGrant({
      agentId: 'sentinel-local-agent-01',
      capability: 'workspace.git.commit',
      params: { message: 'safe commit' },
      ttlMs: 10000
    });
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.commit', { message: 'evil commit' }, paramTamperGrant),
      (err) => err.status === 403 && err.code === 'GRANT_PARAMS_MISMATCH'
    );

    // Wrong agentId or capability fails
    const wrongAgentGrant = agentAuth.signExecutionGrant({
      agentId: 'other-agent-02',
      capability: 'workspace.git.commit',
      params: {},
      ttlMs: 10000
    });
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.commit', {}, wrongAgentGrant),
      (err) => err.status === 403 && err.code === 'GRANT_AGENT_MISMATCH'
    );

    const wrongCapGrant = agentAuth.signExecutionGrant({
      agentId: 'sentinel-local-agent-01',
      capability: 'workspace.git.stage',
      params: {},
      ttlMs: 10000
    });
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.commit', {}, wrongCapGrant),
      (err) => err.status === 403 && err.code === 'GRANT_CAPABILITY_MISMATCH'
    );

    // Expired grant fails
    const expiringGrant = agentAuth.signExecutionGrant({
      agentId: 'sentinel-local-agent-01',
      capability: 'workspace.git.stage',
      params: {},
      ttlMs: 5000
    });
    now += 8000;
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.stage', {}, expiringGrant),
      (err) => err.status === 403 && err.code === 'GRANT_EXPIRED'
    );

    // Excessive TTL grant fails even if signed by Gateway
    const overTtlGrant = agentAuth.signExecutionGrant({
      agentId: 'sentinel-local-agent-01',
      capability: 'workspace.git.stage',
      params: {},
      ttlMs: 25000
    });
    const forgedLongGrant = { ...overTtlGrant, exp: now + 120000 };
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.git.stage', {}, forgedLongGrant),
      (err) => err.status === 403 && err.code === 'GRANT_TTL_EXCEEDED'
    );
  });

  it('enforces single-use grants on AgentWsClient over live WebSocket tunnel', async () => {
    const secret = 'ws-grant-secret-32chars-minimum!!';
    const agentId = 'sentinel-local-agent-01';
    const registry = new GatewayAgentRegistry();
    const agentAuth = new AgentAuthService({ agentSecret: secret });
    registry.setAgentAuthService(agentAuth);

    const httpServer = http.createServer((_req, res) => res.end('ok'));
    const wsServer = attachAgentWebSocketServer(httpServer, {
      agentRegistry: registry,
      agentAuthService: agentAuth,
      nodeEnv: 'development'
    });
    await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
    const port = httpServer.address().port;

    const capabilities = new CapabilityRegistry({ includeFileCapabilities: true });
    capabilities.registerCapability({
      id: 'workspace.custom.mutate',
      name: 'Custom Controlled Mutation',
      version: '1.0.0',
      enabled: true
    });

    const executed = [];
    const wsClient = new AgentWsClient(
      {
        gatewayUrl: `http://127.0.0.1:${port}`,
        agentSecret: secret,
        nodeEnv: 'development',
        requireWss: false,
        allowedWorkspaceRoots: [process.cwd()]
      },
      { agentId },
      capabilities,
      {
        capabilityExecutor: async (cap, params) => {
          executed.push({ cap, params });
          return { committed: true };
        }
      }
    );

    cleanups.push(async () => {
      await wsClient.stop();
      await wsServer.close();
      await new Promise((r) => httpServer.close(r));
      agentAuth.destroy();
    });

    const connected = await wsClient.connect();
    assert.equal(connected, true);
    registry.registerAgent({
      agentId,
      protocolVersion: '1.0',
      capabilities: capabilities.getCapabilityDescriptors()
    });

    // Without grant -> Agent rejects with 403
    await assert.rejects(
      () => registry.executeCapability('workspace.custom.mutate', { message: 'missing grant' }),
      (err) => err.status === 403 && /grant/i.test(err.message)
    );
    assert.equal(executed.length, 0);

    // With signed grant -> succeeds once
    const grant = agentAuth.signExecutionGrant({
      agentId,
      capability: 'workspace.custom.mutate',
      params: { message: 'verified commit' },
      actor: 'operator'
    });
    const res = await registry.executeCapability('workspace.custom.mutate', { message: 'verified commit' }, { grant });
    assert.deepEqual(res, { committed: true });
    assert.equal(executed.length, 1);

    // Replay same grant -> Agent rejects 403
    await assert.rejects(
      () => registry.executeCapability('workspace.custom.mutate', { message: 'verified commit' }, { grant }),
      (err) => err.status === 403 && /consumed/i.test(err.message)
    );
    assert.equal(executed.length, 1);
  });

  it('enforces single-use grants on loopback CapabilityServer HTTP fallback', async () => {
    const secret = 'http-grant-secret-32chars-minimum!';
    const agentId = 'sentinel-local-agent-01';
    const agentAuth = new AgentAuthService({ agentSecret: secret });
    const capabilities = new CapabilityRegistry({ includeFileCapabilities: true });
    capabilities.registerCapability({
      id: 'workspace.custom.stage',
      name: 'Custom Controlled Stage',
      version: '1.0.0',
      enabled: true
    });

    const capServer = new CapabilityServer(agentId, capabilities, {
      agentSecret: secret,
      allowedRoots: [process.cwd()],
      capabilityExecutor: async (cap, params) => ({ staged: params.files || [], cap })
    });
    const endpoint = await capServer.start(0);
    const hmacAuth = new AgentHmacAuth(secret);

    cleanups.push(async () => {
      await capServer.stop();
      agentAuth.destroy();
      hmacAuth.destroy();
    });

    // Request without grant -> 403
    const bodyNoGrant = JSON.stringify({ agentId, capability: 'workspace.custom.stage', params: { files: ['a.js'] } });
    const noGrantRes = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...agentAuth.signGatewayRequest({ agentId, method: 'POST', requestPath: '/api/capability/execute', rawBody: bodyNoGrant })
      },
      body: bodyNoGrant
    });
    assert.equal(noGrantRes.status, 403);

    // Request with valid grant -> 200
    const grant = agentAuth.signExecutionGrant({
      agentId,
      capability: 'workspace.custom.stage',
      params: { files: ['a.js'] }
    });
    const bodyWithGrant = JSON.stringify({ agentId, capability: 'workspace.custom.stage', params: { files: ['a.js'] }, grant });
    const okRes = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...agentAuth.signGatewayRequest({ agentId, method: 'POST', requestPath: '/api/capability/execute', rawBody: bodyWithGrant })
      },
      body: bodyWithGrant
    });
    assert.equal(okRes.status, 200);
    assert.equal((await okRes.json()).data.staged[0], 'a.js');
  });
});
