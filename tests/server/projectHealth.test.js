/**
 * KS Sentinel 2.0 — Gateway Project Health & AI Explanation Integration Tests
 * Module 16: Project Health
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { CapabilityRegistry } = require('../../agent/src/capabilities');
const { CapabilityServer } = require('../../agent/src/transport/capabilityServer');
const { PolicyStore } = require('../../server/src/policy/policyStore');
const { createIsolatedTestContext } = require('./testHelpers');

test('Module 16: Gateway Project Health Endpoints & AI Warning Explanation', async (t) => {
  const ctx = await createIsolatedTestContext();
  const baseUrl = ctx.baseUrl;
  const cookie = await ctx.loginAsOperator();

  const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-m16-srv-ws-'));
  const projDir = path.join(wsRoot, 'demo-proj');
  fs.mkdirSync(projDir, { recursive: true });
  fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({
    name: 'demo-proj',
    scripts: { build: 'vite build' },
    dependencies: { ws: '^8.0.0' }
  }));

  const agentId = 'm16_health_agent';
  const registry = new CapabilityRegistry({ includeProjectCapabilities: true });
  const capServer = new CapabilityServer(agentId, registry, {
    agentSecret: ctx.testAgentSecret,
    allowedRoots: [wsRoot]
  });
  const endpoint = await capServer.start(0);

  let projectId = null;

  t.before(() => {
    const ws = ctx.wsStore.createWorkspace({
      name: 'Health Test Workspace',
      rootPath: wsRoot,
      agentId
    });
    const proj = ctx.projStore.createProject({
      name: 'Demo Health Project',
      workspaceId: ws.id,
      rootPath: projDir
    });
    projectId = proj.id;
  });

  t.after(async () => {
    await capServer.stop();
    ctx.cleanup();
    fs.rmSync(wsRoot, { recursive: true, force: true });
  });

  await t.test('Rejects unauthenticated requests and unknown projectIds', async () => {
    assert.equal((await fetch(`${baseUrl}/api/projects/${projectId}/health`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/projects/${projectId}/health/explain`, { method: 'POST' })).status, 401);

    const notFound = await fetch(`${baseUrl}/api/projects/proj_missing/health`, {
      headers: { Cookie: cookie }
    });
    assert.equal(notFound.status, 404);
  });

  await t.test('Returns 409 AGENT_UNAVAILABLE before target agent registers', async () => {
    const res = await fetch(`${baseUrl}/api/projects/${projectId}/health`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 409);
  });

  await t.test('Evaluates all 6 health dimensions and provides deterministic + AI explanations once Agent connects', async () => {
    const regBody = JSON.stringify({
      agentId,
      agentName: 'Health Agent',
      agentVersion: '2.0.0',
      protocolVersion: '1.0',
      platform: process.platform,
      arch: process.arch,
      endpoint,
      capabilities: registry.getCapabilityDescriptors()
    });
    const regRes = await fetch(`${baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders(agentId, '/api/agent/register', regBody),
      body: regBody
    });
    assert.equal(regRes.status, 200);

    const healthRes = await fetch(`${baseUrl}/api/projects/${projectId}/health`, {
      headers: { Cookie: cookie }
    });
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();

    assert.equal(health.project.id, projectId);
    assert.equal(health.overallStatus, 'warn');
    for (const key of ['git', 'dependencies', 'build', 'tests', 'environment', 'security']) {
      assert.ok(health.checks[key], `Missing health dimension: ${key}`);
    }
    assert.ok(health.warnings.length > 0);

    // Deterministic fallback explanation when AI key is not set
    const detRes = await fetch(`${baseUrl}/api/projects/${projectId}/health/explain`, {
      method: 'POST',
      headers: { Cookie: cookie }
    });
    assert.equal(detRes.status, 200);
    const det = await detRes.json();
    assert.equal(det.aiConfigured, false);
    assert.equal(det.usedAi, false);
    assert.ok(det.explanation.includes('Recommended action'));

    // With configured mock AI provider
    const aiSvc = ctx.app.locals.aiService;
    const prevKey = aiSvc.apiKey;
    const prevUrl = aiSvc.rawBaseUrl;
    const prevLoopback = aiSvc.allowLoopbackInTest;
    const prevFetch = aiSvc.fetchFn;
    try {
      aiSvc.apiKey = 'test-openai-key';
      aiSvc.provider = 'openai';
      aiSvc.rawBaseUrl = 'https://api.openai.com/v1/chat/completions';
      aiSvc.fetchFn = async () => new Response(JSON.stringify({
        choices: [{ message: { content: 'Commit lockfile and build client bundle cleanly.' } }]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });

      const aiRes = await fetch(`${baseUrl}/api/projects/${projectId}/health/explain`, {
        method: 'POST',
        headers: { Cookie: cookie }
      });
      assert.equal(aiRes.status, 200);
      const aiData = await aiRes.json();
      assert.equal(aiData.aiConfigured, true);
      assert.equal(aiData.usedAi, true);
      assert.match(aiData.explanation, /Commit lockfile/);
    } finally {
      aiSvc.apiKey = prevKey;
      aiSvc.rawBaseUrl = prevUrl;
      aiSvc.allowLoopbackInTest = prevLoopback;
      aiSvc.fetchFn = prevFetch;
    }

    // Emergency mode blocks AI explanation while preserving read-only health check
    const prevPolicyStore = ctx.app.locals.policyEngine.policyStore;
    const isoPolicyStore = new PolicyStore(path.join(ctx.tmpDir, 'policies.json'));
    ctx.app.locals.policyEngine.policyStore = isoPolicyStore;
    isoPolicyStore.setMode('emergency', { updatedBy: 'operator', reason: 'Test lock' });
    try {
      const readInEmg = await fetch(`${baseUrl}/api/projects/${projectId}/health`, {
        headers: { Cookie: cookie }
      });
      assert.equal(readInEmg.status, 200);

      const explainInEmg = await fetch(`${baseUrl}/api/projects/${projectId}/health/explain`, {
        method: 'POST',
        headers: { Cookie: cookie }
      });
      assert.equal(explainInEmg.status, 403);
    } finally {
      ctx.app.locals.policyEngine.policyStore = prevPolicyStore;
    }
  });
});
