/**
 * KS Sentinel 2.0 — Operator Authentication & Authorization Security Tests
 * Phase 0 / SEC-AUTH-01
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { createIsolatedTestContext } = require('./testHelpers');
const { hashPassword } = require('../../server/src/security/authService');

test('SEC-AUTH-01: Operator Authentication & Authorization', async (t) => {
  const ctx = await createIsolatedTestContext();
  t.after(() => ctx.cleanup());

  await t.test('Public endpoints remain accessible without session', async () => {
    const healthRes = await fetch(`${ctx.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);

    const sessRes = await fetch(`${ctx.baseUrl}/api/auth/session`);
    assert.equal(sessRes.status, 200);
    const sessData = await sessRes.json();
    assert.equal(sessData.authenticated, false);
    assert.equal(sessData.configured, true);
    assert.equal(sessData.user, null);
  });

  await t.test('All operator routes reject unauthenticated requests with 401', async () => {
    const protectedRoutes = [
      { method: 'GET', path: '/api/agent/status' },
      { method: 'GET', path: '/api/machine/info' },
      { method: 'GET', path: '/api/workspaces' },
      { method: 'GET', path: '/api/workspaces/active' },
      { method: 'POST', path: '/api/workspaces', body: { name: 'Unauth WS' } },
      { method: 'GET', path: '/api/projects' },
      { method: 'GET', path: '/api/projects/active' },
      { method: 'POST', path: '/api/projects', body: { name: 'Unauth Proj' } },
      { method: 'GET', path: '/api/files/list' },
      { method: 'GET', path: '/api/files/stat?filePath=package.json' },
      { method: 'GET', path: '/api/files/content?filePath=README.md' }
    ];

    for (const route of protectedRoutes) {
      const res = await fetch(`${ctx.baseUrl}${route.path}`, {
        method: route.method,
        headers: route.body ? { 'Content-Type': 'application/json' } : undefined,
        body: route.body ? JSON.stringify(route.body) : undefined
      });
      assert.equal(res.status, 401, `Expected 401 for ${route.method} ${route.path}`);
    }
  });

  await t.test('Login rejects invalid credentials and missing fields', async () => {
    const missingRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(missingRes.status, 400);

    const wrongPassRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: 'wrong-password' })
    });
    assert.equal(wrongPassRes.status, 401);

    const wrongUserRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'attacker', password: ctx.testPassword })
    });
    assert.equal(wrongUserRes.status, 401);
  });

  await t.test('Unconfigured gateway authentication fails closed with 503', async () => {
    const unconfiguredCtx = await createIsolatedTestContext({
      authConfig: { username: 'operator', passwordHash: null, password: null }
    });
    try {
      const res = await fetch(`${unconfiguredCtx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: 'any-password' })
      });
      assert.equal(res.status, 503);
      const data = await res.json();
      assert.equal(data.code, 'AUTH_NOT_CONFIGURED');
    } finally {
      unconfiguredCtx.cleanup();
    }
  });

  await t.test('Valid login sets HttpOnly SameSite=Strict cookie and unlocks operator APIs', async () => {
    const loginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: ctx.testPassword })
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie');
    assert.ok(setCookie.includes('ks_sentinel_session='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));

    const cookie = setCookie.split(';')[0];

    const sessRes = await fetch(`${ctx.baseUrl}/api/auth/session`, {
      headers: { Cookie: cookie }
    });
    assert.equal(sessRes.status, 200);
    const sessData = await sessRes.json();
    assert.equal(sessData.authenticated, true);
    assert.equal(sessData.user.username, 'operator');
    assert.equal(sessData.user.role, 'operator');

    const wsRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      headers: { Cookie: cookie }
    });
    assert.equal(wsRes.status, 200);
  });

  await t.test('Tampered and malformed session cookies are rejected with 401', async () => {
    const tampered = [
      'ks_sentinel_session=forged-short-token',
      'ks_sentinel_session=' + 'A'.repeat(43),
      'ks_sentinel_session=invalid!chars$here'
    ];
    for (const badCookie of tampered) {
      const res = await fetch(`${ctx.baseUrl}/api/workspaces`, {
        headers: { Cookie: badCookie }
      });
      assert.equal(res.status, 401);
    }
  });

  await t.test('Logout invalidates session server-side and blocks cookie replay', async () => {
    const cookie = await ctx.loginAsOperator();

    const okBefore = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      headers: { Cookie: cookie }
    });
    assert.equal(okBefore.status, 200);

    const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(logoutRes.status, 200);
    const clearHeader = logoutRes.headers.get('set-cookie');
    assert.ok(clearHeader.includes('Max-Age=0'));

    const replayRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      headers: { Cookie: cookie }
    });
    assert.equal(replayRes.status, 401);
  });

  await t.test('Re-logging in rotates session token and invalidates prior cookie (fixation defense)', async () => {
    const oldCookie = await ctx.loginAsOperator();

    const reloginRes = await fetch(`${ctx.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: oldCookie
      },
      body: JSON.stringify({ username: 'operator', password: ctx.testPassword })
    });
    assert.equal(reloginRes.status, 200);
    const newCookie = reloginRes.headers.get('set-cookie').split(';')[0];
    assert.notEqual(newCookie, oldCookie);

    const oldCheck = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      headers: { Cookie: oldCookie }
    });
    assert.equal(oldCheck.status, 401);

    const newCheck = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      headers: { Cookie: newCookie }
    });
    assert.equal(newCheck.status, 200);
  });

  await t.test('Session expires after idle timeout and absolute TTL', async () => {
    let fakeNow = 1_700_000_000_000;
    const timedCtx = await createIsolatedTestContext({
      authConfig: {
        username: 'operator',
        passwordHash: hashPassword('timed-pass-123'),
        sessionTtlMs: 10_000,
        idleTimeoutMs: 3_000,
        nowFn: () => fakeNow
      }
    });

    try {
      const cookie = await timedCtx.loginAsOperator('operator', 'timed-pass-123');

      // Advance 2s (within 3s idle window) -> still valid & refreshes lastSeenAt
      fakeNow += 2_000;
      const aliveRes = await fetch(`${timedCtx.baseUrl}/api/workspaces`, {
        headers: { Cookie: cookie }
      });
      assert.equal(aliveRes.status, 200);

      // Advance 4s without activity -> exceeds 3s idle timeout -> 401
      fakeNow += 4_000;
      const idleExpiredRes = await fetch(`${timedCtx.baseUrl}/api/workspaces`, {
        headers: { Cookie: cookie }
      });
      assert.equal(idleExpiredRes.status, 401);

      // New login, keep active every 2s until >10s absolute TTL -> expires
      const cookie2 = await timedCtx.loginAsOperator('operator', 'timed-pass-123');
      for (let i = 0; i < 4; i++) {
        fakeNow += 2_200;
        const r = await fetch(`${timedCtx.baseUrl}/api/workspaces`, {
          headers: { Cookie: cookie2 }
        });
        assert.equal(r.status, 200);
      }
      // Now past 10s absolute TTL (8.8s + 2.2s = 11s) despite <3s idle
      fakeNow += 2_200;
      const ttlExpiredRes = await fetch(`${timedCtx.baseUrl}/api/workspaces`, {
        headers: { Cookie: cookie2 }
      });
      assert.equal(ttlExpiredRes.status, 401);
    } finally {
      timedCtx.cleanup();
    }
  });

  await t.test('CSRF Origin guard blocks untrusted cross-origin mutations with 403', async () => {
    const cookie = await ctx.loginAsOperator();

    const evilRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: 'https://attacker.example'
      },
      body: JSON.stringify({ name: 'CSRF Test' })
    });
    assert.equal(evilRes.status, 403);
    const evilData = await evilRes.json();
    assert.equal(evilData.code, 'CSRF_ORIGIN_MISMATCH');

    const trustedRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: 'http://localhost:5173'
      },
      body: JSON.stringify({ name: 'Legitimate Dev WS' })
    });
    assert.equal(trustedRes.status, 201);
  });
});
