/**
 * KS Sentinel 2.0 — Policy Engine Tests (Phase 4 / P4-1)
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { PolicyStore } = require('../../server/src/policy/policyStore');
const {
  PolicyEngine,
  RISK_TIERS,
  POLICY_DECISIONS
} = require('../../server/src/policy/policyEngine');
const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { FileService } = require('../../server/src/fileService');
const { hashPassword } = require('../../server/src/security/authService');

function readAuditEntries(auditLogPath) {
  if (!fs.existsSync(auditLogPath)) return [];
  return fs.readFileSync(auditLogPath, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
}

describe('Phase 4 / P4-1: Policy Engine & Store', () => {
  const tempDirs = [];

  function makeTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-policy-test-'));
    tempDirs.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    }
  });

  it('evaluates risk tiers deterministically and operates independently with Rakshak UNKNOWN posture', () => {
    const dir = makeTempDir();
    const store = new PolicyStore(path.join(dir, 'policies.json'));
    const engine = new PolicyEngine({ policyStore: store });

    assert.equal(engine.getMode(), 'standard');
    assert.equal(engine.getPosture(), 'UNKNOWN');

    const readEval = engine.evaluate({ capability: 'workspace.file.read', source: 'human' });
    assert.equal(readEval.decision, POLICY_DECISIONS.ALLOW);
    assert.equal(readEval.riskTier, RISK_TIERS.LOW);
    assert.equal(readEval.posture, 'UNKNOWN');
    assert.equal(readEval.requireStepUp, false);
    assert.equal(readEval.mutationGateOpen, false);

    const medEval = engine.evaluate({ capability: 'workspace.git.commit', source: 'human' });
    assert.equal(medEval.decision, POLICY_DECISIONS.REQUIRE_APPROVAL);
    assert.equal(medEval.riskTier, RISK_TIERS.MEDIUM);
    assert.equal(medEval.requireStepUp, false);

    const highEval = engine.evaluate({ capability: 'workspace.git.push', source: 'human' });
    assert.equal(highEval.decision, POLICY_DECISIONS.REQUIRE_APPROVAL);
    assert.equal(highEval.riskTier, RISK_TIERS.HIGH);
    assert.equal(highEval.requireStepUp, true);

    const unknownEval = engine.evaluate({ capability: 'shell.exec.arbitrary', source: 'human' });
    assert.equal(unknownEval.decision, POLICY_DECISIONS.DENY);
    assert.equal(unknownEval.riskTier, RISK_TIERS.CRITICAL);
    assert.equal(unknownEval.ruleId, 'RULE_DEFAULT_DENY_UNKNOWN');
  });

  it('enforces AI != Authority across standard, strict, and emergency modes', () => {
    const dir = makeTempDir();
    const store = new PolicyStore(path.join(dir, 'policies.json'));
    const engine = new PolicyEngine({ policyStore: store });

    // Standard: AI allowed read-only context, denied direct execution of mutations
    const aiReadStd = engine.evaluate({ capability: 'workspace.file.read', source: 'ai' });
    assert.equal(aiReadStd.decision, POLICY_DECISIONS.ALLOW);

    const aiCommitStd = engine.evaluate({ capability: 'workspace.git.commit', source: 'ai' });
    assert.equal(aiCommitStd.decision, POLICY_DECISIONS.DENY);
    assert.equal(aiCommitStd.ruleId, 'RULE_AI_NOT_AUTHORITY');

    const aiPushStd = engine.evaluate({ capability: 'workspace.git.push', source: 'ai' });
    assert.equal(aiPushStd.decision, POLICY_DECISIONS.DENY);
    assert.equal(aiPushStd.requireStepUp, true);

    // Strict: AI read requires human confirmation; human MEDIUM requires step-up
    engine.setMode('strict', { actor: 'operator', reason: 'Heightened guard' });
    const aiReadStrict = engine.evaluate({ capability: 'workspace.file.read', source: 'ai' });
    assert.equal(aiReadStrict.decision, POLICY_DECISIONS.REQUIRE_APPROVAL);

    const humanMedStrict = engine.evaluate({ capability: 'workspace.git.commit', source: 'human' });
    assert.equal(humanMedStrict.decision, POLICY_DECISIONS.REQUIRE_APPROVAL);
    assert.equal(humanMedStrict.requireStepUp, true);

    // Emergency: Human read-only allowed; AI & all mutations denied
    engine.setMode('emergency', { actor: 'operator', reason: 'Incident' });
    assert.equal(engine.evaluate({ capability: 'workspace.file.read', source: 'human' }).decision, POLICY_DECISIONS.ALLOW);
    assert.equal(engine.evaluate({ capability: 'workspace.file.read', source: 'ai' }).decision, POLICY_DECISIONS.DENY);
    assert.equal(engine.evaluate({ capability: 'workspace.git.commit', source: 'human' }).decision, POLICY_DECISIONS.DENY);
    assert.equal(engine.evaluate({ capability: 'workspace.git.push', source: 'human' }).decision, POLICY_DECISIONS.DENY);
  });

  it('respects ELEVATED and LOCKDOWN postures and keeps privileged mutation gate closed', () => {
    const dir = makeTempDir();
    const store = new PolicyStore(path.join(dir, 'policies.json'));
    let currentPosture = 'ELEVATED';
    const engine = new PolicyEngine({
      policyStore: store,
      postureProvider: () => currentPosture
    });

    const medElevated = engine.evaluate({ capability: 'workspace.git.stage', source: 'human' });
    assert.equal(medElevated.decision, POLICY_DECISIONS.REQUIRE_APPROVAL);
    assert.equal(medElevated.requireStepUp, true);

    // Even if explicitly asserted at runtime, mutations remain blocked in P4-1
    assert.throws(
      () => engine.assertCapabilityAllowed({ capability: 'workspace.git.stage', source: 'human' }),
      (err) => err.status === 403 && err.code === 'MUTATION_GATE_CLOSED'
    );

    currentPosture = 'LOCKDOWN';
    assert.equal(engine.evaluate({ capability: 'machine.info.read', source: 'human' }).decision, POLICY_DECISIONS.ALLOW);
    assert.equal(engine.evaluate({ capability: 'workspace.file.read', source: 'human' }).decision, POLICY_DECISIONS.DENY);
    assert.equal(engine.evaluate({ capability: 'workspace.git.push', source: 'human' }).decision, POLICY_DECISIONS.DENY);
  });

  it('recovers corrupted policies.json via backup and rolls back failed writes', () => {
    const dir = makeTempDir();
    const storePath = path.join(dir, 'policies.json');
    fs.writeFileSync(storePath, '{not valid json', 'utf8');

    const store = new PolicyStore(storePath);
    assert.equal(store.getMode(), 'standard');
    assert.ok(store.lastCorruptBackup && fs.existsSync(store.lastCorruptBackup));

    // Persist valid mode then simulate save failure
    store.setMode('strict', { updatedBy: 'operator', reason: 'Persisted' });
    const reloaded = new PolicyStore(storePath);
    assert.equal(reloaded.getMode(), 'strict');

    reloaded.saveToDisk = () => {
      const err = new Error('Simulated disk error');
      err.status = 500;
      err.code = 'STORAGE_WRITE_FAILED';
      throw err;
    };
    assert.throws(() => reloaded.setMode('emergency'), { code: 'STORAGE_WRITE_FAILED' });
    assert.equal(reloaded.getMode(), 'strict');
  });

  it('protects /api/policy endpoints (auth, CSRF, Zod, step-up password, audit) and enforces policy in FileService', async () => {
    const dir = makeTempDir();
    const wsStore = new WorkspaceStore(path.join(dir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(dir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();
    let mockPosture = 'UNKNOWN';
    const policyStoragePath = path.join(dir, 'policies.json');
    const auditLogPath = path.join(dir, 'audit.log');
    const testPassword = 'phase4-policy-stepup-pass';

    const app = createApp({
      workspaceStore: wsStore,
      projectStore: projStore,
      agentRegistry: registry,
      policyStoragePath,
      postureProvider: () => mockPosture,
      authConfig: { username: 'operator', passwordHash: hashPassword(testPassword) },
      agentAuthConfig: { agentSecret: 'phase4-agent-secret-32-chars-minimum' },
      auditLogPath
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
      // Unauthenticated requests fail closed
      const unauthRes = await fetch(`${baseUrl}/api/policy/rules`);
      assert.equal(unauthRes.status, 401);

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: testPassword })
      });
      assert.equal(loginRes.status, 200);
      const cookie = loginRes.headers.get('set-cookie').split(';')[0];

      // GET /api/policy/rules (Gateway unlocks mutationGateOpen once P4-1/P4-2/P4-3 are active)
      const rulesRes = await fetch(`${baseUrl}/api/policy/rules`, { headers: { Cookie: cookie } });
      assert.equal(rulesRes.status, 200);
      const rulesData = await rulesRes.json();
      assert.equal(rulesData.mode, 'standard');
      assert.equal(rulesData.mutationGateOpen, true);
      assert.equal(rulesData.invariants.aiCannotAuthorize, true);

      // CSRF blocks cross-origin PUT
      const csrfRes = await fetch(`${baseUrl}/api/policy/mode`, {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://evil.example',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ mode: 'strict', stepUpPassword: testPassword })
      });
      assert.equal(csrfRes.status, 403);

      // Validation rejects invalid mode & unknown properties
      const badModeRes = await fetch(`${baseUrl}/api/policy/mode`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'permissive', stepUpPassword: testPassword })
      });
      assert.equal(badModeRes.status, 400);

      // Step-up password required
      const noPassRes = await fetch(`${baseUrl}/api/policy/mode`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'strict' })
      });
      assert.equal(noPassRes.status, 401);
      assert.equal((await noPassRes.json()).code, 'STEP_UP_REQUIRED');

      // Wrong password rejected
      const wrongPassRes = await fetch(`${baseUrl}/api/policy/mode`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'strict', stepUpPassword: 'wrong-password' })
      });
      assert.equal(wrongPassRes.status, 401);
      assert.equal((await wrongPassRes.json()).code, 'INVALID_CREDENTIALS');

      // Valid step-up succeeds
      const okModeRes = await fetch(`${baseUrl}/api/policy/mode`, {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'strict', reason: 'Operator hardening', stepUpPassword: testPassword })
      });
      assert.equal(okModeRes.status, 200);
      const okModeData = await okModeRes.json();
      assert.equal(okModeData.policy.mode, 'strict');
      assert.equal(okModeData.mutationGateOpen, true);

      // Evaluate endpoint reflects updated mode
      const evalRes = await fetch(`${baseUrl}/api/policy/evaluate`, {
        method: 'POST',
        headers: { Cookie: cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ capability: 'workspace.git.commit', source: 'human' })
      });
      assert.equal(evalRes.status, 200);
      const evalData = await evalRes.json();
      assert.equal(evalData.decision, 'REQUIRE_APPROVAL');
      assert.equal(evalData.requireStepUp, true);

      // FileService respects PolicyEngine LOCKDOWN posture
      registry.registerAgent({
        agentId: 'sentinel-local-agent-01',
        protocolVersion: '1.0',
        capabilities: ['workspace.file.list'],
        capabilityHandler: async () => ({ root: dir, currentPath: dir, items: [], total: 0, truncated: false, offset: 0, limit: 100 })
      });
      const okList = await fetch(`${baseUrl}/api/files/list?workspaceId=ws_default_01`, {
        headers: { Cookie: cookie }
      });
      assert.equal(okList.status, 200);

      mockPosture = 'LOCKDOWN';
      const lockedList = await fetch(`${baseUrl}/api/files/list?workspaceId=ws_default_01`, {
        headers: { Cookie: cookie }
      });
      assert.equal(lockedList.status, 403);
      const lockedBody = await lockedList.json();
      assert.equal(lockedBody.code, 403);
      assert.match(lockedBody.message, /LOCKDOWN/);

      // Audit log recorded events without password leakage
      const rawAudit = fs.readFileSync(auditLogPath, 'utf8');
      assert.equal(rawAudit.includes(testPassword), false);
      assert.equal(rawAudit.includes('wrong-password'), false);
      const entries = readAuditEntries(auditLogPath);
      assert.ok(entries.some((e) => e.event === 'auth.stepup.failure'));
      assert.ok(entries.some((e) => e.event === 'auth.stepup.success'));
      assert.ok(entries.some((e) => e.event === 'policy.mode.updated' && e.target === 'strict'));
    } finally {
      if (app.locals.authService) app.locals.authService.destroy();
      if (app.locals.agentAuthService) app.locals.agentAuthService.destroy();
      server.close();
    }
  });
});
