/**
 * KS Sentinel 2.0 — Execution Broker Integration & Unit Tests
 * Phase 4 / P4-2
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
const { PolicyStore } = require('../../server/src/policy/policyStore');
const { PolicyEngine } = require('../../server/src/policy/policyEngine');
const { ExecutionBroker } = require('../../server/src/broker/executionBroker');
const { AgentAuthService } = require('../../server/src/security/agentAuth');
const { hashPassword } = require('../../server/src/security/authService');

function readAuditEntries(auditLogPath) {
  if (!fs.existsSync(auditLogPath)) return [];
  return fs.readFileSync(auditLogPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

describe('Phase 4 / P4-2: Execution Broker & Signed Grants', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn();
    }
  });

  function setupIsolatedBroker({ nowFn = () => Date.now(), mutationDispatchEnabled = false, posture = 'UNKNOWN' } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-broker-test-'));
    const wsStore = new WorkspaceStore(path.join(dir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(dir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();
    const policyStore = new PolicyStore(path.join(dir, 'policies.json'));
    const policyEngine = new PolicyEngine({
      policyStore,
      mutationDispatchEnabled,
      postureProvider: () => posture
    });
    const agentAuthService = new AgentAuthService({
      agentSecret: 'broker-test-agent-secret-32chars!!',
      nowFn
    });
    const auditLogPath = path.join(dir, 'audit.log');
    const testPassword = 'broker-stepup-password-123';

    const app = createApp({
      workspaceStore: wsStore,
      projectStore: projStore,
      agentRegistry: registry,
      policyStore,
      policyEngine,
      agentAuthService,
      authConfig: { username: 'operator', passwordHash: hashPassword(testPassword) },
      auditLogPath
    });

    return { dir, wsStore, registry, policyStore, policyEngine, agentAuthService, auditLogPath, testPassword, app };
  }

  it('queues MEDIUM/HIGH approvals, enforces step-up on HIGH, respects MUTATION_GATE_CLOSED, and blocks AI bypass', async () => {
    const ctx = setupIsolatedBroker({ mutationDispatchEnabled: false });
    const server = ctx.app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    cleanups.push(async () => {
      if (ctx.app.locals.authService) ctx.app.locals.authService.destroy();
      ctx.agentAuthService.destroy();
      await new Promise((r) => server.close(r));
      fs.rmSync(ctx.dir, { recursive: true, force: true });
    });

    // Unauthenticated broker access denied
    assert.equal((await fetch(`${baseUrl}/api/broker/requests`)).status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password: ctx.testPassword })
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    // AI cannot submit mutation capability through Broker (AI != Authority)
    const aiMutRes = await fetch(`${baseUrl}/api/broker/requests`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'workspace.git.commit',
        source: 'ai',
        params: { message: 'ai tries commit' },
        workspaceId: 'ws_default_01'
      })
    });
    assert.equal(aiMutRes.status, 403);
    assert.equal((await aiMutRes.json()).code, 'POLICY_DENIED');

    // Read-only LOW request reports ALLOWED without approval queue
    const lowRes = await fetch(`${baseUrl}/api/broker/requests`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ capability: 'workspace.file.list', source: 'human', workspaceId: 'ws_default_01' })
    });
    assert.equal(lowRes.status, 200);
    assert.equal((await lowRes.json()).requiresApproval, false);

    // HIGH request creates PENDING_APPROVAL item
    const highCreate = await fetch(`${baseUrl}/api/broker/requests`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        capability: 'workspace.git.push',
        source: 'human',
        params: { branch: 'main' },
        workspaceId: 'ws_default_01',
        reason: 'Deploy fix'
      })
    });
    assert.equal(highCreate.status, 202);
    const highData = await highCreate.json();
    assert.equal(highData.request.status, 'PENDING_APPROVAL');
    assert.equal(highData.request.requireStepUp, true);
    const highId = highData.request.id;

    // Cross-origin CSRF reject blocked
    const csrfReject = await fetch(`${baseUrl}/api/broker/requests/${highId}/reject`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'spoof' })
    });
    assert.equal(csrfReject.status, 403);

    // Approve HIGH without step-up password -> 401 STEP_UP_REQUIRED
    const noStepUp = await fetch(`${baseUrl}/api/broker/requests/${highId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(noStepUp.status, 401);
    assert.equal((await noStepUp.json()).code, 'STEP_UP_REQUIRED');

    // Approve HIGH with wrong password -> 401 INVALID_CREDENTIALS
    const badStepUp = await fetch(`${baseUrl}/api/broker/requests/${highId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepUpPassword: 'wrong-password' })
    });
    assert.equal(badStepUp.status, 401);
    assert.equal((await badStepUp.json()).code, 'INVALID_CREDENTIALS');

    // Approve HIGH with valid step-up still blocked in P4-2 because mutationDispatchEnabled is false
    const gatedApprove = await fetch(`${baseUrl}/api/broker/requests/${highId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepUpPassword: ctx.testPassword })
    });
    assert.equal(gatedApprove.status, 403);
    assert.equal((await gatedApprove.json()).code, 'MUTATION_GATE_CLOSED');

    // Operator can reject pending request cleanly
    const rejectRes = await fetch(`${baseUrl}/api/broker/requests/${highId}/reject`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Deferred to P4-4' })
    });
    assert.equal(rejectRes.status, 200);
    assert.equal((await rejectRes.json()).request.status, 'REJECTED');

    // Double decision blocked -> 409 BROKER_ALREADY_DECIDED
    const doubleRes = await fetch(`${baseUrl}/api/broker/requests/${highId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepUpPassword: ctx.testPassword })
    });
    assert.equal(doubleRes.status, 409);

    // Ensure no passwords or signatures leaked in audit log
    const rawAudit = fs.readFileSync(ctx.auditLogPath, 'utf8');
    assert.equal(rawAudit.includes(ctx.testPassword), false);
    assert.equal(rawAudit.includes('wrong-password'), false);
    const entries = readAuditEntries(ctx.auditLogPath);
    assert.ok(entries.some((e) => e.event === 'broker.request.created'));
    assert.ok(entries.some((e) => e.event === 'broker.approve.blocked'));
    assert.ok(entries.some((e) => e.event === 'broker.request.rejected'));
  });

  it('mints short-lived signed single-use grant on approval when mutation dispatch is enabled and handles expiration/policy shift', async () => {
    let now = 1_700_000_000_000;
    const ctx = setupIsolatedBroker({ nowFn: () => now, mutationDispatchEnabled: true });
    let capturedGrant = null;
    ctx.registry.registerAgent({
      agentId: 'sentinel-local-agent-01',
      protocolVersion: '1.0',
      capabilities: ['workspace.git.commit', 'workspace.git.push'],
      capabilityHandler: async (cap, params, opts) => {
        capturedGrant = opts?.grant || null;
        return { ok: true, cap, params };
      }
    });

    const broker = new ExecutionBroker({
      policyEngine: ctx.policyEngine,
      agentRegistry: ctx.registry,
      agentAuthService: ctx.agentAuthService,
      workspaceStore: ctx.wsStore,
      requestTtlMs: 30000,
      grantTtlMs: 10000,
      nowFn: () => now
    });

    cleanups.push(async () => {
      if (ctx.app.locals.authService) ctx.app.locals.authService.destroy();
      ctx.agentAuthService.destroy();
      fs.rmSync(ctx.dir, { recursive: true, force: true });
    });

    // MEDIUM request in standard mode approves without step-up and passes signed grant
    const created = broker.createRequest({
      actor: 'operator',
      source: 'human',
      capability: 'workspace.git.commit',
      params: { message: 'signed commit' },
      workspaceId: 'ws_default_01'
    });
    const execResult = await broker.approveRequest(created.request.id, {
      actor: 'operator',
      stepUpVerified: false
    });
    assert.equal(execResult.request.status, 'EXECUTED');
    assert.ok(capturedGrant && capturedGrant.grantId);
    assert.equal(capturedGrant.capability, 'workspace.git.commit');
    assert.equal(capturedGrant.exp, now + 10000);

    // Expired request returns 410 BROKER_REQUEST_EXPIRED
    const expReq = broker.createRequest({
      actor: 'operator',
      source: 'human',
      capability: 'workspace.git.commit',
      params: { message: 'late' },
      workspaceId: 'ws_default_01'
    });
    now += 40000;
    await assert.rejects(
      () => broker.approveRequest(expReq.request.id, { actor: 'operator', stepUpVerified: true }),
      (err) => err.status === 410 && err.code === 'BROKER_REQUEST_EXPIRED'
    );

    // Policy escalation while pending (switching to emergency mode) denies approval
    const escReq = broker.createRequest({
      actor: 'operator',
      source: 'human',
      capability: 'workspace.git.commit',
      params: { message: 'blocked by emergency' },
      workspaceId: 'ws_default_01'
    });
    ctx.policyEngine.setMode('emergency', { actor: 'operator', reason: 'Freeze' });
    await assert.rejects(
      () => broker.approveRequest(escReq.request.id, { actor: 'operator', stepUpVerified: true }),
      (err) => err.status === 403 && err.code === 'POLICY_DENIED'
    );
    assert.equal(broker.getRequest(escReq.request.id).status, 'REJECTED');
  });
});
