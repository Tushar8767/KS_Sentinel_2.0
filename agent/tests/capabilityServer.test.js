/**
 * KS Sentinel 2.0 — Local Sentinel Agent CapabilityServer Authentication Tests
 * Phase 0 / SEC-AUTH-02
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const { CapabilityRegistry } = require('../src/capabilities');
const { CapabilityServer } = require('../src/transport/capabilityServer');
const { signHmac } = require('../src/security/hmacAuth');

test('CapabilityServer HMAC Authentication & Payload Guards (SEC-AUTH-02)', async (t) => {
  const secret = 'capability-server-test-secret-32c!';
  const agentId = 'cap_test_agent';
  const registry = new CapabilityRegistry({ includeFileCapabilities: true });

  const sandboxDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-cap-srv-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-cap-out-'));
  fs.writeFileSync(path.join(sandboxDir, 'sample.txt'), 'hello cap server');
  fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'outside');

  const capServer = new CapabilityServer(agentId, registry, {
    agentSecret: secret,
    allowedRoots: [sandboxDir]
  });

  const endpoint = await capServer.start(0);

  t.after(async () => {
    await capServer.stop();
    fs.rmSync(sandboxDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  });

  function buildGatewayHeaders(rawBody, opts = {}) {
    const timestamp = opts.timestamp || String(Date.now());
    const nonce = opts.nonce || crypto.randomBytes(16).toString('hex');
    const sig = signHmac({
      secret: opts.secret || secret,
      timestamp,
      nonce,
      method: 'POST',
      requestPath: '/api/capability/execute',
      rawBody
    });
    return {
      'Content-Type': 'application/json',
      'X-Agent-Id': opts.headerAgentId || agentId,
      'X-Gateway-Timestamp': timestamp,
      'X-Gateway-Nonce': nonce,
      'X-Gateway-Signature': sig
    };
  }

  await t.test('Rejects unauthenticated request with 401', async () => {
    const res = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, capability: 'workspace.file.list', params: { rootPath: sandboxDir } })
    });
    assert.equal(res.status, 401);
  });

  await t.test('Rejects invalid HMAC signature with 401', async () => {
    const body = JSON.stringify({ agentId, capability: 'workspace.file.list', params: { rootPath: sandboxDir } });
    const res = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: buildGatewayHeaders(body, { secret: 'wrong-secret' }),
      body
    });
    assert.equal(res.status, 401);
  });

  await t.test('Rejects mismatched X-Agent-Id and mismatched payload.agentId with 403', async () => {
    const body = JSON.stringify({ agentId, capability: 'workspace.file.list', params: { rootPath: sandboxDir } });
    const res1 = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: buildGatewayHeaders(body, { headerAgentId: 'other-agent' }),
      body
    });
    assert.equal(res1.status, 403);

    const bodyMismatch = JSON.stringify({ agentId: 'other-agent', capability: 'workspace.file.list', params: { rootPath: sandboxDir } });
    const res2 = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: buildGatewayHeaders(bodyMismatch),
      body: bodyMismatch
    });
    assert.equal(res2.status, 403);
  });

  await t.test('Executes capability on valid signed Gateway request and blocks nonce replay', async () => {
    const body = JSON.stringify({ agentId, capability: 'workspace.file.list', params: { rootPath: sandboxDir } });
    const headers = buildGatewayHeaders(body);

    const res = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers,
      body
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.equal(data.data.items[0].name, 'sample.txt');

    // Replay same nonce -> 401
    const replayRes = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers,
      body
    });
    assert.equal(replayRes.status, 401);
  });

  await t.test('Rejects oversized payload (> 1 MB) with 413', async () => {
    const bigBody = JSON.stringify({ agentId, capability: 'workspace.file.list', params: { padding: 'A'.repeat(1024 * 1024 + 100) } });
    const res = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: buildGatewayHeaders(bigBody),
      body: bigBody
    });
    assert.equal(res.status, 413);
  });

  await t.test('Rejects rootPath outside CapabilityServer allowedRoots with 403', async () => {
    const body = JSON.stringify({ agentId, capability: 'workspace.file.list', params: { rootPath: outsideDir } });
    const res = await fetch(`${endpoint}/api/capability/execute`, {
      method: 'POST',
      headers: buildGatewayHeaders(body),
      body
    });
    assert.equal(res.status, 403);
  });
});
