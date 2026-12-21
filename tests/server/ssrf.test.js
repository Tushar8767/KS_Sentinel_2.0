/**
 * KS Sentinel 2.0 — SSRF Protection Tests
 * Phase 0 / SEC-SSRF-01
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { validateAgentEndpoint } = require('../../server/src/security/ssrfGuard');
const { createIsolatedTestContext } = require('./testHelpers');

test('SEC-SSRF-01: Gateway SSRF Protection on Agent Endpoints', async (t) => {
  await t.test('validateAgentEndpoint rejects cloud metadata, private LAN, external domains, redirects, and privileged ports', () => {
    const forbidden = [
      'http://169.254.169.254/latest/meta-data',
      'http://169.254.169.254:8080',
      'http://10.0.0.5:8080',
      'http://172.16.0.10:8080',
      'http://192.168.1.100:8080',
      'http://0.0.0.0:8080',
      'http://evil-attacker.com:8080',
      'http://user:pass@127.0.0.1:8080',
      'http://127.0.0.1:8080/evil/path',
      'http://127.0.0.1:8080?x=1',
      'http://127.0.0.1:80',
      'http://127.0.0.1',
      'file:///etc/passwd',
      'http://127.0.0.1:5000'
    ];

    for (const url of forbidden) {
      assert.throws(() => validateAgentEndpoint(url, { gatewayPort: 5000 }), (err) => err.status === 400, `Should reject: ${url}`);
    }
  });

  await t.test('validateAgentEndpoint disables HTTP endpoints when ALLOW_AGENT_HTTP_ENDPOINTS=false', () => {
    assert.throws(() => {
      validateAgentEndpoint('http://127.0.0.1:51234', { allowAgentHttpEndpoints: 'false' });
    }, (err) => err.code === 'AGENT_HTTP_DISABLED');
  });

  await t.test('validateAgentEndpoint accepts clean loopback URLs on non-privileged ports', () => {
    assert.equal(validateAgentEndpoint('http://127.0.0.1:51234/'), 'http://127.0.0.1:51234');
    assert.equal(validateAgentEndpoint('http://localhost:51235'), 'http://localhost:51235');
    assert.equal(validateAgentEndpoint('http://[::1]:51236'), 'http://[::1]:51236');
  });

  await t.test('POST /api/agent/register rejects SSRF endpoints via Gateway API', async () => {
    const ctx = await createIsolatedTestContext();
    try {
      const ssrfTargets = [
        'http://169.254.169.254',
        'http://10.0.0.1:9000',
        'http://evil.example:8080'
      ];
      for (const endpoint of ssrfTargets) {
        const body = JSON.stringify({
          agentId: 'ssrf-test-agent',
          protocolVersion: '1.0',
          capabilities: [{ id: 'workspace.file.list', enabled: true }],
          endpoint
        });
        const res = await fetch(`${ctx.baseUrl}/api/agent/register`, {
          method: 'POST',
          headers: ctx.signAgentHeaders('ssrf-test-agent', '/api/agent/register', body),
          body
        });
        assert.equal(res.status, 400, `Gateway should reject SSRF endpoint ${endpoint}`);
      }
    } finally {
      ctx.cleanup();
    }
  });

  await t.test('Gateway blocks HTTP 302 redirects from loopback endpoint and maps unreachable endpoints to 502', async () => {
    const redirectServer = http.createServer((_req, res) => {
      res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
      res.end();
    });
    await new Promise((resolve) => redirectServer.listen(0, '127.0.0.1', resolve));
    const redirectPort = redirectServer.address().port;

    const ctx = await createIsolatedTestContext();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-ssrf-ws-'));
    const ws = ctx.wsStore.createWorkspace({
      name: 'SSRF Redirect Test WS',
      rootPath: tmpDir,
      agentId: 'redirect-agent'
    });

    try {
      const cookie = await ctx.loginAsOperator();
      const regBody = JSON.stringify({
        agentId: 'redirect-agent',
        protocolVersion: '1.0',
        capabilities: [{ id: 'workspace.file.list', enabled: true }],
        endpoint: `http://127.0.0.1:${redirectPort}`
      });
      const regRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
        method: 'POST',
        headers: ctx.signAgentHeaders('redirect-agent', '/api/agent/register', regBody),
        body: regBody
      });
      assert.equal(regRes.status, 200);

      // Attempting file list triggers fetch with redirect: 'error' -> 502 (never follows 302!)
      const fileRes = await fetch(`${ctx.baseUrl}/api/files/list?workspaceId=${ws.id}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(fileRes.status, 502);
    } finally {
      redirectServer.close();
      ctx.cleanup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
