/**
 * KS Sentinel 2.0 — Activity Center Timeline Service & API Tests
 * Module 15: Activity Center
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { AuditLogger } = require('../../server/src/security/auditLog');
const { ActivityService, ACTIVITY_CATEGORIES, classifyAuditEntry } = require('../../server/src/activity/activityService');
const { createIsolatedTestContext } = require('./testHelpers');

test('Module 15: ActivityService Classification, Audit Resilience & Gateway Routes', async (t) => {
  await t.test('AuditLogger.readRecent skips malformed JSONL lines gracefully and preserves valid entries', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-audit-resilient-'));
    try {
      const logPath = path.join(tmpDir, 'audit.log');
      const logger = new AuditLogger({ logPath });
      logger.record({ event: 'auth.login.success', actor: 'operator', role: 'operator', outcome: 'success', status: 200 });
      fs.appendFileSync(logPath, '{corrupted-partial-line\n', 'utf8');
      logger.record({ event: 'workspace.open', actor: 'operator', role: 'operator', outcome: 'success', target: 'ws1', status: 200 });

      const recent = logger.readRecent(10);
      assert.equal(recent.length, 2);
      assert.equal(recent[0].event, 'auth.login.success');
      assert.equal(recent[1].event, 'workspace.open');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('classifyAuditEntry covers all 7 unified categories and derives severities accurately', () => {
    const samples = [
      { event: 'capability.execute', target: 'system.processes.list', expectedCat: 'system' },
      { event: 'broker.execute.success', target: 'workspace.git.commit', expectedCat: 'git' },
      { event: 'capability.execute', target: 'workspace.git.status', expectedCat: 'git' },
      { event: 'workspace.create', target: 'ws-1', expectedCat: 'workspace' },
      { event: 'capability.execute', target: 'workspace.file.read', expectedCat: 'workspace' },
      { event: 'ai.chat.completed', target: 'ws-1', expectedCat: 'ai' },
      { event: 'broker.ai_proposal.created', target: 'workspace.git.stage', expectedCat: 'ai' },
      { event: 'policy.mode.updated', target: 'strict', expectedCat: 'security' },
      { event: 'auth.login.failure', outcome: 'denied', status: 401, expectedCat: 'security', expectedSev: 'warn' },
      { event: 'agent.enrolled', target: 'laptop-02', expectedCat: 'machine' },
      { event: 'agent.revoked', target: 'laptop-02', expectedCat: 'machine', expectedSev: 'warn' },
      { event: 'agent.ws.connected', target: 'sentinel-local-agent-01', expectedCat: 'agent' }
    ];

    for (const s of samples) {
      const classified = classifyAuditEntry(s, 0);
      assert.equal(classified.category, s.expectedCat, `Expected ${s.event} (${s.target}) -> ${s.expectedCat}`);
      if (s.expectedSev) {
        assert.equal(classified.severity, s.expectedSev);
      }
    }
    assert.deepEqual(ACTIVITY_CATEGORIES, ['system', 'git', 'workspace', 'ai', 'security', 'machine', 'agent']);
  });

  await t.test('ActivityService filters by category, outcome, search and paginates reverse chronologically', () => {
    const fakeLogger = {
      readRecent: () => [
        { timestamp: '2026-12-22T10:00:00.000Z', event: 'agent.register', actor: 'agent-1', role: 'agent', outcome: 'success', target: 'agent-1', status: 200 },
        { timestamp: '2026-12-22T10:01:00.000Z', event: 'workspace.create', actor: 'operator', role: 'operator', outcome: 'success', target: 'ws-demo', status: 201 },
        { timestamp: '2026-12-22T10:02:00.000Z', event: 'broker.execute.success', actor: 'operator', role: 'gateway', outcome: 'success', target: 'workspace.git.commit', status: 200 },
        { timestamp: '2026-12-22T10:03:00.000Z', event: 'auth.stepup.failure', actor: 'operator', role: 'operator', outcome: 'denied', target: 'stepup', status: 403 }
      ]
    };
    const svc = new ActivityService({ auditLogger: fakeLogger });

    const all = svc.queryActivity({ limit: 2, offset: 0 });
    assert.equal(all.total, 4);
    assert.equal(all.filteredTotal, 4);
    assert.equal(all.truncated, true);
    assert.equal(all.items[0].event, 'auth.stepup.failure'); // newest first
    assert.equal(all.counts.all, 4);
    assert.equal(all.counts.security, 1);
    assert.equal(all.counts.git, 1);
    assert.equal(all.counts.workspace, 1);
    assert.equal(all.counts.agent, 1);

    const gitOnly = svc.queryActivity({ category: 'git' });
    assert.equal(gitOnly.filteredTotal, 1);
    assert.equal(gitOnly.items[0].target, 'workspace.git.commit');

    const deniedOnly = svc.queryActivity({ outcome: 'denied', search: 'stepup' });
    assert.equal(deniedOnly.filteredTotal, 1);
    assert.equal(deniedOnly.items[0].category, 'security');

    const summary = svc.getSummary({ limit: 2 });
    assert.equal(summary.recent.length, 2);
    assert.equal(summary.total, 4);
  });

  await t.test('Gateway /api/activity and /api/activity/summary enforce auth, Zod queries, and return sanitized live events', async () => {
    const ctx = await createIsolatedTestContext();
    try {
      const unauth = await fetch(`${ctx.baseUrl}/api/activity`);
      assert.equal(unauth.status, 401);

      const unauthSum = await fetch(`${ctx.baseUrl}/api/activity/summary`);
      assert.equal(unauthSum.status, 401);

      const cookie = await ctx.loginAsOperator();

      // Reject unknown query param & bad category / bounds
      assert.equal((await fetch(`${ctx.baseUrl}/api/activity?unknown=1`, { headers: { Cookie: cookie } })).status, 400);
      assert.equal((await fetch(`${ctx.baseUrl}/api/activity?category=invalid`, { headers: { Cookie: cookie } })).status, 400);
      assert.equal((await fetch(`${ctx.baseUrl}/api/activity?limit=201`, { headers: { Cookie: cookie } })).status, 400);
      assert.equal((await fetch(`${ctx.baseUrl}/api/activity?offset=-1`, { headers: { Cookie: cookie } })).status, 400);

      // Generate real live events through Gateway routes
      const regBody = JSON.stringify({
        agentId: 'act_agent_1',
        agentName: 'Activity Test Host',
        agentVersion: '2.0.0',
        protocolVersion: '1.0',
        platform: 'win32',
        arch: 'x64',
        capabilities: [{ id: 'machine.info.read', enabled: true }]
      });
      const regRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
        method: 'POST',
        headers: ctx.signAgentHeaders('act_agent_1', '/api/agent/register', regBody),
        body: regBody
      });
      assert.equal(regRes.status, 200);

      // Fetch timeline and verify real events without secret leakage
      const actRes = await fetch(`${ctx.baseUrl}/api/activity?limit=20`, {
        headers: { Cookie: cookie }
      });
      assert.equal(actRes.status, 200);
      const actData = await actRes.json();
      assert.ok(actData.total >= 2);
      assert.ok(actData.items.some((e) => e.event === 'auth.login.success' && e.category === 'security'));
      assert.ok(actData.items.some((e) => e.event === 'agent.register' && e.category === 'agent'));

      const serialized = JSON.stringify(actData);
      assert.ok(!serialized.includes(ctx.testPassword));
      assert.ok(!serialized.includes(ctx.testAgentSecret));

      const sumRes = await fetch(`${ctx.baseUrl}/api/activity/summary?limit=3`, {
        headers: { Cookie: cookie }
      });
      assert.equal(sumRes.status, 200);
      const sumData = await sumRes.json();
      assert.ok(sumData.recent.length <= 3 && sumData.recent.length >= 2);
    } finally {
      ctx.cleanup();
    }
  });
});
