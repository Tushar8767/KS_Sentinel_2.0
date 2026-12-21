/**
 * KS Sentinel 2.0 — Gateway <-> Agent HMAC Authentication & Anti-Hijack Tests
 * Phase 0 / SEC-AUTH-02
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}
const { createIsolatedTestContext } = require('./testHelpers');
const { LocalSentinelAgent } = require('../../agent/src/agent');

test('SEC-AUTH-02: Gateway <-> Agent HMAC Authentication & Identity Protection', async (t) => {
  const ctx = await createIsolatedTestContext({
    agentAuthConfig: {
      agentSecret: 'sec-auth-02-shared-secret-32chars!',
      allowedAgentIds: 'allowed-agent-01,allowed-agent-02'
    },
    agentSecret: 'sec-auth-02-shared-secret-32chars!'
  });
  t.after(() => ctx.cleanup());

  await t.test('Agent routes reject unsigned and malformed requests with 401', async () => {
    const endpoints = ['/api/agent/register', '/api/agent/heartbeat', '/api/agent/disconnect'];
    for (const ep of endpoints) {
      const res = await fetch(`${ctx.baseUrl}${ep}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: 'allowed-agent-01', protocolVersion: '1.0' })
      });
      assert.equal(res.status, 401, `Expected 401 for unsigned ${ep}`);
    }
  });

  await t.test('Unconfigured AGENT_SECRET fails closed with 503', async () => {
    const unconfiguredCtx = await createIsolatedTestContext({
      agentAuthConfig: { agentSecret: null }
    });
    try {
      const res = await fetch(`${unconfiguredCtx.baseUrl}/api/agent/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: 'any', protocolVersion: '1.0' })
      });
      assert.equal(res.status, 503);
      const data = await res.json();
      assert.equal(data.code, 'AGENT_AUTH_NOT_CONFIGURED');
    } finally {
      unconfiguredCtx.cleanup();
    }
  });

  await t.test('Wrong secret, expired timestamp, disallowed agentId, and mismatched body agentId are rejected', async () => {
    const payload = { agentId: 'allowed-agent-01', protocolVersion: '1.0', capabilities: [] };
    const bodyStr = JSON.stringify(payload);

    // Wrong secret
    const badSigRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', bodyStr, { secret: 'wrong-secret' }),
      body: bodyStr
    });
    assert.equal(badSigRes.status, 401);

    // Expired timestamp
    const expiredRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', bodyStr, {
        timestamp: String(Date.now() - 120_000)
      }),
      body: bodyStr
    });
    assert.equal(expiredRes.status, 401);

    // Disallowed agentId
    const rogueBody = JSON.stringify({ agentId: 'rogue-agent', protocolVersion: '1.0' });
    const rogueRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('rogue-agent', '/api/agent/register', rogueBody),
      body: rogueBody
    });
    assert.equal(rogueRes.status, 403);

    // Header X-Agent-Id != body.agentId
    const mismatchBody = JSON.stringify({ agentId: 'allowed-agent-02', protocolVersion: '1.0' });
    const mismatchRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', mismatchBody),
      body: mismatchBody
    });
    assert.equal(mismatchRes.status, 403);
  });

  await t.test('Replay nonce is rejected and active connected agent slot resists hijack (409)', async () => {
    const regBody = JSON.stringify({ agentId: 'allowed-agent-01', protocolVersion: '1.0', capabilities: [] });
    const headers = ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', regBody);

    const firstRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers,
      body: regBody
    });
    assert.equal(firstRes.status, 200);

    // Replay same nonce
    const replayRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers,
      body: regBody
    });
    assert.equal(replayRes.status, 401);
    const replayData = await replayRes.json();
    assert.equal(replayData.code, 'AGENT_NONCE_REPLAY');

    // Different allowed agent tries to overwrite live connected slot -> 409
    const hijackBody = JSON.stringify({ agentId: 'allowed-agent-02', protocolVersion: '1.0', capabilities: [] });
    const hijackRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-02', '/api/agent/register', hijackBody),
      body: hijackBody
    });
    assert.equal(hijackRes.status, 409);

    // Same agent reconnecting is allowed -> 200
    const reconnectRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', regBody),
      body: regBody
    });
    assert.equal(reconnectRes.status, 200);

    // Clean disconnect
    const discBody = JSON.stringify({ agentId: 'allowed-agent-01', reason: 'test done' });
    const discRes = await fetch(`${ctx.baseUrl}/api/agent/disconnect`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/disconnect', discBody),
      body: discBody
    });
    assert.equal(discRes.status, 200);
  });

  await t.test('Heartbeat with mismatched agentId returns 409 AGENT_ID_MISMATCH without disturbing active session', async () => {
    const regBody = JSON.stringify({ agentId: 'allowed-agent-01', protocolVersion: '1.0', capabilities: [] });
    const regRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/register', regBody),
      body: regBody
    });
    assert.equal(regRes.status, 200);

    const mismatchHbBody = JSON.stringify({ agentId: 'allowed-agent-02', state: 'CONNECTED', uptimeSeconds: 5 });
    const mismatchHbRes = await fetch(`${ctx.baseUrl}/api/agent/heartbeat`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-02', '/api/agent/heartbeat', mismatchHbBody),
      body: mismatchHbBody
    });
    assert.equal(mismatchHbRes.status, 409);
    const mismatchData = await mismatchHbRes.json();
    assert.equal(mismatchData.code, 'AGENT_ID_MISMATCH');

    const okHbBody = JSON.stringify({ agentId: 'allowed-agent-01', state: 'CONNECTED', uptimeSeconds: 10 });
    const okHbRes = await fetch(`${ctx.baseUrl}/api/agent/heartbeat`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/heartbeat', okHbBody),
      body: okHbBody
    });
    assert.equal(okHbRes.status, 200);
    const okData = await okHbRes.json();
    assert.equal(okData.status, 'acknowledged');

    const discBody = JSON.stringify({ agentId: 'allowed-agent-01', reason: 'cleanup' });
    await fetch(`${ctx.baseUrl}/api/agent/disconnect`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('allowed-agent-01', '/api/agent/disconnect', discBody),
      body: discBody
    });
  });

  await t.test('End-to-end signed Gateway <-> LocalSentinelAgent <-> CapabilityServer execution', async () => {
    const tmpFilesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-agent-e2e-files-'));
    fs.writeFileSync(path.join(tmpFilesDir, 'readme.txt'), 'Authenticated capability channel');

    const ws = ctx.wsStore.createWorkspace({
      name: 'Auth Agent E2E WS',
      rootPath: tmpFilesDir,
      agentId: 'allowed-agent-01'
    });

    const agent = new LocalSentinelAgent({
      gatewayUrl: ctx.baseUrl,
      agentId: 'allowed-agent-01',
      agentSecret: ctx.testAgentSecret,
      allowedWorkspaceRoots: [tmpFilesDir],
      heartbeatIntervalMs: 60000
    });

    try {
      await agent.start();
      assert.equal(agent.transport.isConnected(), true);

      // Direct unauthenticated request to CapabilityServer must fail with 401
      const unauthCapRes = await fetch(`${agent.capabilityServer.endpoint}/api/capability/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: 'allowed-agent-01',
          capability: 'workspace.file.list',
          params: { rootPath: tmpFilesDir }
        })
      });
      assert.equal(unauthCapRes.status, 401);

      // Authenticated operator request through Gateway executes via signed CapabilityServer
      const cookie = await ctx.loginAsOperator();
      const filesRes = await fetch(`${ctx.baseUrl}/api/files/list?workspaceId=${ws.id}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(filesRes.status, 200);
      const filesData = await filesRes.json();
      assert.ok(filesData.items.some((i) => i.name === 'readme.txt'));
    } finally {
      await agent.stop('e2e test cleanup');
      fs.rmSync(tmpFilesDir, { recursive: true, force: true });
    }
  });
});
