/**
 * KS Sentinel 2.0 — Phase 2 Group B (P2-2) Tests
 * Store Corruption Preservation, Persistence Rollback, and Append-Only Security Audit Log
 */

if (!process.env.NODE_ENV) {
  process.env.NODE_ENV = 'development';
}

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const WebSocket = require('ws');

const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { AuditLogger } = require('../../server/src/security/auditLog');
const { signHmac } = require('../../server/src/security/agentAuth');
const { createIsolatedTestContext } = require('./testHelpers');

function makeStorageError(detail = 'ENOSPC: C:\\internal\\secret\\disk.json') {
  const err = new Error(`Failed to persist store: ${detail}`);
  err.status = 500;
  err.code = 'STORAGE_WRITE_FAILED';
  return err;
}

test('P2-2 Store Integrity, Rollback & Security Audit Logging', async (t) => {
  await t.test('Corrupt workspaces.json and projects.json are preserved as .bak backups and defaults are seeded', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-corrupt-store-'));
    try {
      const wsPath = path.join(tmpDir, 'workspaces.json');
      const projPath = path.join(tmpDir, 'projects.json');
      fs.writeFileSync(wsPath, '{ broken-workspace-json', 'utf8');
      fs.writeFileSync(projPath, 'not-json-at-all', 'utf8');

      const wsStore = new WorkspaceStore(wsPath);
      const projStore = new ProjectStore(projPath, wsStore);

      assert.ok(wsStore.lastCorruptBackup, 'WorkspaceStore should record backup path');
      assert.match(path.basename(wsStore.lastCorruptBackup), /^workspaces\.json\.corrupt\..+\.bak$/);
      assert.equal(fs.readFileSync(wsStore.lastCorruptBackup, 'utf8'), '{ broken-workspace-json');

      assert.ok(projStore.lastCorruptBackup, 'ProjectStore should record backup path');
      assert.match(path.basename(projStore.lastCorruptBackup), /^projects\.json\.corrupt\..+\.bak$/);
      assert.equal(fs.readFileSync(projStore.lastCorruptBackup, 'utf8'), 'not-json-at-all');

      assert.equal(wsStore.listWorkspaces().workspaces.length, 1);
      assert.equal(wsStore.getActiveWorkspace().id, 'ws_default_01');
      assert.equal(projStore.listProjects().projects.length, 1);
      assert.equal(projStore.getActiveProject('ws_default_01').id, 'proj_default_01');

      const repairedWs = JSON.parse(fs.readFileSync(wsPath, 'utf8'));
      const repairedProj = JSON.parse(fs.readFileSync(projPath, 'utf8'));
      assert.equal(repairedWs.activeWorkspaceId, 'ws_default_01');
      assert.equal(repairedProj.activeProjects.ws_default_01, 'proj_default_01');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('Store mutations roll back in-memory state on persistence failure (including cascade delete)', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-rollback-unit-'));
    try {
      const wsStore = new WorkspaceStore(path.join(tmpDir, 'workspaces.json'));
      const projStore = new ProjectStore(path.join(tmpDir, 'projects.json'), wsStore);
      wsStore.setProjectStore(projStore);

      const wsRoot = path.join(tmpDir, 'ws-a');
      const projRoot = path.join(wsRoot, 'proj-a');
      fs.mkdirSync(projRoot, { recursive: true });

      const ws = wsStore.createWorkspace({ name: 'Workspace A', rootPath: wsRoot });
      wsStore.openWorkspace(ws.id);
      const proj = projStore.createProject({
        workspaceId: ws.id,
        name: 'Project A',
        rootPath: projRoot
      });
      projStore.openProject(proj.id);

      const originalWsSave = wsStore.saveToDisk.bind(wsStore);
      const originalProjSave = projStore.saveToDisk.bind(projStore);

      // 1. Fail WorkspaceStore save on update & create
      wsStore.saveToDisk = () => { throw makeStorageError(); };
      assert.throws(() => wsStore.updateWorkspace(ws.id, { name: 'Mutated Name' }), (err) => err.code === 'STORAGE_WRITE_FAILED');
      assert.equal(wsStore.getWorkspace(ws.id).name, 'Workspace A');

      const wsBRoot = path.join(tmpDir, 'ws-b');
      fs.mkdirSync(wsBRoot, { recursive: true });
      assert.throws(
        () => wsStore.createWorkspace({ name: 'Workspace B', rootPath: wsBRoot }),
        (err) => err.code === 'STORAGE_WRITE_FAILED'
      );
      assert.equal(wsStore.listWorkspaces().workspaces.length, 2);
      assert.equal(wsStore.getActiveWorkspace().id, ws.id);

      // 2. Fail cascade delete on ProjectStore save -> both workspace and child project roll back
      wsStore.saveToDisk = originalWsSave;
      projStore.saveToDisk = () => { throw makeStorageError(); };
      assert.throws(() => wsStore.deleteWorkspace(ws.id), (err) => err.code === 'STORAGE_WRITE_FAILED');
      assert.ok(wsStore.getWorkspace(ws.id), 'Workspace should be restored after cascade save failure');
      assert.equal(wsStore.getActiveWorkspace().id, ws.id);
      assert.ok(projStore.getProject(proj.id), 'Child project should be restored after cascade save failure');
      assert.equal(projStore.getActiveProject(ws.id).id, proj.id);

      // 3. Fail ProjectStore mutation save
      assert.throws(() => projStore.updateProject(proj.id, { name: 'Should Rollback' }), (err) => err.code === 'STORAGE_WRITE_FAILED');
      assert.equal(projStore.getProject(proj.id).name, 'Project A');
      assert.throws(() => projStore.deleteProject(proj.id), (err) => err.code === 'STORAGE_WRITE_FAILED');
      assert.ok(projStore.getProject(proj.id));

      projStore.saveToDisk = originalProjSave;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  await t.test('Gateway API returns sanitized 500 STORAGE_WRITE_FAILED and preserves memory when store write fails', async () => {
    const ctx = await createIsolatedTestContext();
    try {
      const cookie = await ctx.loginAsOperator();
      const candidateRoot = path.join(ctx.tmpDir, 'ws-api-fail');
      fs.mkdirSync(candidateRoot, { recursive: true });

      const originalSave = ctx.wsStore.saveToDisk.bind(ctx.wsStore);
      ctx.wsStore.saveToDisk = () => { throw makeStorageError('SENSITIVE_PATH_C:\\secret\\workspaces.json'); };

      const failRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie
        },
        body: JSON.stringify({ name: 'Should Fail', rootPath: candidateRoot })
      });

      assert.equal(failRes.status, 500);
      const errBody = await failRes.json();
      assert.equal(errBody.code, 'STORAGE_WRITE_FAILED');
      assert.equal(errBody.message, 'Internal persistence error.');
      assert.ok(!JSON.stringify(errBody).includes('SENSITIVE_PATH'), '500 response must not leak raw disk error details');

      ctx.wsStore.saveToDisk = originalSave;

      const listRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
        headers: { Cookie: cookie }
      });
      const list = await listRes.json();
      assert.equal(list.workspaces.length, 1, 'Workspace list should remain unchanged after rolled-back save failure');
    } finally {
      ctx.cleanup();
    }
  });

  await t.test('AuditLogger appends JSONL security events across auth, workspaces, projects, WS agent, and capabilities without leaking secrets', async () => {
    const ctx = await createIsolatedTestContext({
      allowedWorkspaceRoots: []
    });

    let wsClient = null;
    try {
      // 1. Direct detail redaction check
      const redacted = ctx.auditLogger.record({
        event: 'security.test.redaction',
        actor: 'tester',
        role: 'system',
        outcome: 'info',
        target: 'self',
        status: 200,
        detail: {
          password: 'RAW_PASSWORD_MUST_NOT_APPEAR',
          token: 'RAW_TOKEN_MUST_NOT_APPEAR',
          secret: 'RAW_SECRET_MUST_NOT_APPEAR',
          content: 'RAW_FILE_CONTENT_MUST_NOT_APPEAR',
          signature: 'RAW_SIG_MUST_NOT_APPEAR',
          safeField: 'visible-value'
        }
      });
      assert.equal(redacted.detail.safeField, 'visible-value');
      assert.equal(redacted.detail.password, undefined);

      // 2. Failed login + successful login
      const badLogin = await fetch(`${ctx.baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'operator', password: 'wrong-secret-password!' })
      });
      assert.equal(badLogin.status, 401);

      const cookie = await ctx.loginAsOperator();

      // 3. Workspace + Project lifecycle via HTTP
      const wsRoot = path.join(ctx.tmpDir, 'audit-ws');
      const projRoot = path.join(wsRoot, 'audit-proj');
      fs.mkdirSync(projRoot, { recursive: true });
      const sampleFile = path.join(wsRoot, 'readme.txt');
      fs.writeFileSync(sampleFile, 'TOP_SECRET_FILE_BODY_SHOULD_NEVER_BE_LOGGED', 'utf8');

      const wsRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Audit WS', rootPath: wsRoot })
      });
      assert.equal(wsRes.status, 201);
      const createdWs = await wsRes.json();

      const openWsRes = await fetch(`${ctx.baseUrl}/api/workspaces/${createdWs.id}/open`, {
        method: 'POST',
        headers: { Cookie: cookie }
      });
      assert.equal(openWsRes.status, 200);

      const projRes = await fetch(`${ctx.baseUrl}/api/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          workspaceId: createdWs.id,
          name: 'Audit Proj',
          rootPath: projRoot
        })
      });
      assert.equal(projRes.status, 201);
      const createdProj = await projRes.json();

      const openProjRes = await fetch(`${ctx.baseUrl}/api/projects/${createdProj.id}/open`, {
        method: 'POST',
        headers: { Cookie: cookie }
      });
      assert.equal(openProjRes.status, 200);

      // 4. Register agent + connect via authenticated WebSocket + execute fs.readFile capability
      const agentId = 'sentinel-local-agent-01';
      const regPayload = {
        agentId,
        agentName: 'Audit Host Agent',
        agentVersion: '2.0.0',
        protocolVersion: '1.0',
        platform: 'win32',
        capabilities: [{ id: 'fs.list', enabled: true }, { id: 'fs.readFile', enabled: true }]
      };
      const regRes = await fetch(`${ctx.baseUrl}/api/agent/register`, {
        method: 'POST',
        headers: ctx.signAgentHeaders(agentId, '/api/agent/register', regPayload),
        body: JSON.stringify(regPayload)
      });
      assert.equal(regRes.status, 200);

      const ts = String(Date.now());
      const nonce = crypto.randomBytes(16).toString('hex');
      const sig = signHmac({
        secret: ctx.testAgentSecret,
        timestamp: ts,
        nonce,
        method: 'GET',
        requestPath: '/ws/agent',
        rawBody: ''
      });
      const wsPort = ctx.server.address().port;
      wsClient = new WebSocket(`ws://127.0.0.1:${wsPort}/ws/agent`, {
        headers: {
          'X-Agent-Id': agentId,
          'X-Agent-Timestamp': ts,
          'X-Agent-Nonce': nonce,
          'X-Agent-Signature': sig
        }
      });

      await new Promise((resolve, reject) => {
        wsClient.once('open', resolve);
        wsClient.once('error', reject);
      });
      await new Promise((r) => setTimeout(r, 40));

      wsClient.on('message', (raw) => {
        const msg = JSON.parse(raw.toString('utf8'));
        if (msg.type === 'capability.request') {
          wsClient.send(JSON.stringify({
            type: 'capability.response',
            requestId: msg.requestId,
            success: true,
            data: {
              path: msg.params.relativePath || 'readme.txt',
              content: 'TOP_SECRET_FILE_BODY_SHOULD_NEVER_BE_LOGGED',
              size: 42
            }
          }));
        }
      });

      const capData = await ctx.registry.executeCapability('fs.readFile', {
        rootPath: wsRoot,
        relativePath: 'readme.txt'
      });
      assert.equal(capData.size, 42);

      // Disconnect WS cleanly
      wsClient.close(1000, 'Done');
      await new Promise((r) => setTimeout(r, 40));

      // 5. Delete project & workspace, then logout
      const delProj = await fetch(`${ctx.baseUrl}/api/projects/${createdProj.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie }
      });
      assert.equal(delProj.status, 200);

      const delWs = await fetch(`${ctx.baseUrl}/api/workspaces/${createdWs.id}`, {
        method: 'DELETE',
        headers: { Cookie: cookie }
      });
      assert.equal(delWs.status, 200);

      const logoutRes = await fetch(`${ctx.baseUrl}/api/auth/logout`, {
        method: 'POST',
        headers: { Cookie: cookie }
      });
      assert.equal(logoutRes.status, 200);

      // Verify JSONL file on disk & event sequence
      assert.ok(fs.existsSync(ctx.auditLogPath), 'Audit log file should exist in isolated tmpDir');
      const rawLog = fs.readFileSync(ctx.auditLogPath, 'utf8');

      // Check zero leakage of secrets/passwords/cookies/file contents
      for (const sensitive of [
        'wrong-secret-password!',
        ctx.testPassword,
        ctx.testAgentSecret,
        cookie,
        'RAW_PASSWORD_MUST_NOT_APPEAR',
        'RAW_TOKEN_MUST_NOT_APPEAR',
        'RAW_SECRET_MUST_NOT_APPEAR',
        'RAW_FILE_CONTENT_MUST_NOT_APPEAR',
        'RAW_SIG_MUST_NOT_APPEAR',
        'TOP_SECRET_FILE_BODY_SHOULD_NEVER_BE_LOGGED'
      ]) {
        assert.ok(!rawLog.includes(sensitive), `Audit log must never expose sensitive value: ${sensitive}`);
      }

      const records = new AuditLogger({ logPath: ctx.auditLogPath }).readRecent(100);
      const events = records.map((r) => r.event);
      for (const expectedEvent of [
        'security.test.redaction',
        'auth.login.failure',
        'auth.login.success',
        'workspace.create',
        'workspace.open',
        'project.create',
        'agent.register',
        'agent.ws.connected',
        'capability.execute',
        'agent.ws.disconnected',
        'project.delete',
        'workspace.delete',
        'auth.logout'
      ]) {
        assert.ok(events.includes(expectedEvent), `Missing expected audit event: ${expectedEvent}`);
      }

      const wsCapEvent = records.find((r) => r.event === 'capability.execute');
      assert.equal(wsCapEvent.target, 'fs.readFile');
      assert.equal(wsCapEvent.outcome, 'success');
      assert.equal(wsCapEvent.detail.relativePath, 'readme.txt');
    } finally {
      if (wsClient && wsClient.readyState === WebSocket.OPEN) {
        wsClient.close();
      }
      ctx.cleanup();
    }
  });
});
