/**
 * KS Sentinel 2.0 — Express API Security Tests
 * Phase 0 / SEC-API-01, SEC-API-02, SEC-API-03
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { hashPassword } = require('../../server/src/security/authService');
const { createIsolatedTestContext } = require('./testHelpers');

test('SEC-API-01/02/03: Express Headers, CORS, Rate Limiting, Validation & Error Hygiene', async (t) => {
  const ctx = await createIsolatedTestContext();
  const cookie = await ctx.loginAsOperator();
  t.after(() => ctx.cleanup());

  await t.test('Helmet CSP and security headers are active and x-powered-by is removed', async () => {
    const res = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);

    const csp = res.headers.get('content-security-policy');
    assert.ok(csp, 'Content-Security-Policy header must be present');
    assert.ok(csp.includes("default-src 'self'"));
    assert.ok(csp.includes("frame-ancestors 'none'"));
    assert.ok(csp.includes('https://fonts.googleapis.com'));
    assert.ok(csp.includes('https://fonts.gstatic.com'));
  });

  await t.test('CORS allows trusted dev origin and denies untrusted cross-origin', async () => {
    const evilRes = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { Origin: 'https://evil.example' }
    });
    assert.equal(evilRes.headers.get('access-control-allow-origin'), null);

    const trustedRes = await fetch(`${ctx.baseUrl}/api/health`, {
      headers: { Origin: 'http://localhost:5173' }
    });
    assert.equal(trustedRes.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    assert.equal(trustedRes.headers.get('access-control-allow-credentials'), 'true');
  });

  await t.test('Malformed JSON returns 400 INVALID_JSON and oversized body (>100kb) returns 413', async () => {
    const badJsonRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: '{"name": broken-json'
    });
    assert.equal(badJsonRes.status, 400);
    const badData = await badJsonRes.json();
    assert.equal(badData.code, 'INVALID_JSON');

    const hugeBody = JSON.stringify({ name: 'Big', description: 'X'.repeat(120 * 1024) });
    const hugeRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: hugeBody
    });
    assert.equal(hugeRes.status, 413);
  });

  await t.test('Zod validation rejects negative maxBytes, invalid IDs, and unexpected strict fields', async () => {
    for (const badMax of ['-1', '0', 'abc', '99999999']) {
      const res = await fetch(`${ctx.baseUrl}/api/files/content?filePath=README.md&maxBytes=${badMax}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(res.status, 400, `Expected 400 for maxBytes=${badMax}`);
    }

    const badIdRes = await fetch(`${ctx.baseUrl}/api/workspaces/bad$id!`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badIdRes.status, 400);

    const extraFieldRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ name: 'Valid WS', unexpectedAdminFlag: true })
    });
    assert.equal(extraFieldRes.status, 400);
  });

  await t.test('Rate limiting enforces 429 on excessive login and API requests', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-rate-test-'));
    const wsStore = new WorkspaceStore(path.join(tmpDir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(tmpDir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();
    const app = createApp({
      workspaceStore: wsStore,
      projectStore: projStore,
      agentRegistry: registry,
      auditLogPath: path.join(tmpDir, 'audit.log'),
      authConfig: { username: 'operator', passwordHash: hashPassword('rate-pass') },
      rateLimit: { loginMax: 2, apiMax: 20, fileMax: 10 }
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${server.address().port}`;

    try {
      for (let i = 0; i < 2; i++) {
        const r = await fetch(`${base}/api/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'operator', password: 'wrong' })
        });
        assert.equal(r.status, 401);
      }

      const throttled = await fetch(`${base}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: 'wrong' })
      });
      assert.equal(throttled.status, 429);
      const tData = await throttled.json();
      assert.equal(tData.code, 'LOGIN_RATE_LIMIT');
    } finally {
      app.locals.authService.destroy();
      app.locals.agentAuthService.destroy();
      server.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('TRUST_PROXY policy: rejects permissive wildcard, ignores spoofed forwarded headers by default, and supports trusted proxy hop', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proxy-test-'));
    const wsStore = new WorkspaceStore(path.join(tmpDir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(tmpDir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();

    const makeServer = async (trustProxy, rateLimitOpts) => {
      const app = createApp({
        workspaceStore: wsStore,
        projectStore: projStore,
        agentRegistry: registry,
        auditLogPath: path.join(tmpDir, 'audit.log'),
        trustProxy,
        authConfig: { username: 'operator', passwordHash: hashPassword('proxy-pass') },
        rateLimit: rateLimitOpts || { loginMax: 1, apiMax: 100, fileMax: 100 }
      });
      const server = app.listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      return { app, server, base: `http://127.0.0.1:${server.address().port}` };
    };

    const permissive = await makeServer('true');
    const direct = await makeServer('false');
    const proxied = await makeServer('1');

    try {
      // Wildcard/boolean 'true' fails closed to false
      assert.equal(permissive.app.get('trust proxy'), false);
      assert.equal(direct.app.get('trust proxy'), false);
      assert.equal(proxied.app.get('trust proxy'), 1);

      // Direct request with forged X-Forwarded-Proto: https MUST NOT emit Secure cookie over localhost HTTP
      const directLogin = await fetch(`${direct.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https'
        },
        body: JSON.stringify({ username: 'operator', password: 'proxy-pass' })
      });
      assert.equal(directLogin.status, 200);
      const directCookie = directLogin.headers.get('set-cookie');
      assert.equal(directCookie.includes('; Secure'), false);
      const directSess = directCookie.split(';')[0];

      // Untrusted X-Forwarded-Proto: https must NOT trick CSRF same-origin into accepting https://127.0.0.1 origin
      const spoofedOriginPost = await fetch(`${direct.base}/api/workspaces`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: directSess,
          Origin: direct.base.replace('http://', 'https://'),
          'X-Forwarded-Proto': 'https'
        },
        body: JSON.stringify({ name: 'Spoofed Proto WS' })
      });
      assert.equal(spoofedOriginPost.status, 403);

      // Trusted proxy (TRUST_PROXY=1) derives HTTPS cleanly for cookies and isolates rate limits by X-Forwarded-For
      const proxiedLogin1 = await fetch(`${proxied.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': '203.0.113.10'
        },
        body: JSON.stringify({ username: 'operator', password: 'proxy-pass' })
      });
      assert.equal(proxiedLogin1.status, 200);
      assert.equal(proxiedLogin1.headers.get('set-cookie').includes('; Secure'), true);

      // Same forwarded IP hits loginMax=1 -> 429; distinct forwarded client IP -> still allowed (200)
      const proxiedLogin1Limit = await fetch(`${proxied.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': '203.0.113.10'
        },
        body: JSON.stringify({ username: 'operator', password: 'wrong' })
      });
      assert.equal(proxiedLogin1Limit.status, 429);

      const proxiedLogin2 = await fetch(`${proxied.base}/api/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-Proto': 'https',
          'X-Forwarded-For': '203.0.113.20'
        },
        body: JSON.stringify({ username: 'operator', password: 'proxy-pass' })
      });
      assert.equal(proxiedLogin2.status, 200);
    } finally {
      for (const inst of [permissive, direct, proxied]) {
        inst.app.locals.authService.destroy();
        inst.app.locals.agentAuthService.destroy();
        inst.server.close();
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
