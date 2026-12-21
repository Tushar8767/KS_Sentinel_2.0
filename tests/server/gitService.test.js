/**
 * KS Sentinel 2.0 — Gateway Controlled Git Service Integration Tests
 * Phase 4 / P4-4
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const { createApp } = require('../../server/src/app');
const { WorkspaceStore } = require('../../server/src/workspaceStore');
const { ProjectStore } = require('../../server/src/projectStore');
const { GatewayAgentRegistry } = require('../../server/src/agentRegistry');
const { AgentCredentialStore } = require('../../server/src/security/agentCredentialStore');
const { hashPassword } = require('../../server/src/security/authService');
const { LocalSentinelAgent } = require('../../agent/src/agent');

describe('Phase 4 / P4-4: Gateway Git APIs via Execution Broker & WebSocket Tunnel', () => {
  const cleanups = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      await fn();
    }
  });

  it('executes read-only Git endpoints and routes Git mutations through ExecutionBroker + GrantVerifier over WebSocket', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-p44-gw-'));
    const repoDir = path.join(dir, 'workspace-repo');
    fs.mkdirSync(repoDir, { recursive: true });
    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.name', 'Sentinel Test'], { cwd: repoDir });
    execFileSync('git', ['config', 'user.email', 'test@sentinel.local'], { cwd: repoDir });
    fs.writeFileSync(path.join(repoDir, 'index.js'), 'const a = 1;\n', 'utf8');
    execFileSync('git', ['add', 'index.js'], { cwd: repoDir });
    execFileSync('git', ['commit', '-m', 'Initial repo commit'], { cwd: repoDir });

    const wsStore = new WorkspaceStore(path.join(dir, 'workspaces.json'));
    const projStore = new ProjectStore(path.join(dir, 'projects.json'), wsStore);
    const registry = new GatewayAgentRegistry();
    const agentSecret = 'git-e2e-agent-secret-32chars-min!';
    const agentId = 'git-agent-01';
    let posture = 'UNKNOWN';
    const password = 'git-operator-passphrase';

    const credentialStore = new AgentCredentialStore({
      storagePath: path.join(dir, 'agents.json'),
      agentCredentials: { [agentId]: agentSecret }
    });
    const app = createApp({
      workspaceStore: wsStore,
      projectStore: projStore,
      agentRegistry: registry,
      agentCredentialStore: credentialStore,
      agentAuthConfig: { agentCredentials: { [agentId]: agentSecret } },
      policyStoragePath: path.join(dir, 'policies.json'),
      auditLogPath: path.join(dir, 'audit.log'),
      postureProvider: () => posture,
      authConfig: { username: 'operator', passwordHash: hashPassword(password) }
    });

    const server = app.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const wsServer = app.attachWebSocket(server, { nodeEnv: 'development' });

    const agent = new LocalSentinelAgent({
      gatewayUrl: baseUrl,
      agentId,
      agentSecret,
      allowedWorkspaceRoots: [fs.realpathSync(repoDir)],
      enableLocalCapabilityHttp: false,
      nodeEnv: 'development',
      requireWss: false,
      heartbeatIntervalMs: 60000
    });

    cleanups.push(async () => {
      await agent.stop('Cleanup');
      await wsServer.close();
      if (app.locals.authService) app.locals.authService.destroy();
      if (app.locals.agentAuthService) app.locals.agentAuthService.destroy();
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    });

    await agent.start();
    assert.equal(agent.wsClient.isConnected(), true);

    const ws = wsStore.createWorkspace({ name: 'Git Test WS', rootPath: repoDir, agentId });

    // Unauthenticated Git access rejected
    assert.equal((await fetch(`${baseUrl}/api/git/status?workspaceId=${ws.id}`)).status, 401);

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'operator', password })
    });
    const cookie = loginRes.headers.get('set-cookie').split(';')[0];

    // Modify file cleanly and query read-only endpoints
    fs.writeFileSync(path.join(repoDir, 'feature.js'), 'export const x = 42;\n', 'utf8');

    const statusRes = await fetch(`${baseUrl}/api/git/status?workspaceId=${ws.id}`, { headers: { Cookie: cookie } });
    assert.equal(statusRes.status, 200);
    const statusData = await statusRes.json();
    assert.equal(statusData.branch, 'main');
    assert.ok(statusData.untracked.includes('feature.js'));

    const logRes = await fetch(`${baseUrl}/api/git/log?workspaceId=${ws.id}&limit=5`, { headers: { Cookie: cookie } });
    assert.equal(logRes.status, 200);
    assert.equal((await logRes.json()).commits[0].subject, 'Initial repo commit');

    // Stage via Broker: POST /api/git/stage -> 202 PENDING_APPROVAL (file not staged yet!)
    const stageQueueRes = await fetch(`${baseUrl}/api/git/stage`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: ws.id, files: ['feature.js'] })
    });
    assert.equal(stageQueueRes.status, 202);
    const stageReq = (await stageQueueRes.json()).request;
    assert.equal(stageReq.status, 'PENDING_APPROVAL');

    // Verify file is still untracked until approved
    const preApproveStatus = await (await fetch(`${baseUrl}/api/git/status?workspaceId=${ws.id}`, { headers: { Cookie: cookie } })).json();
    assert.equal(preApproveStatus.staged.length, 0);

    // Approve stage request -> mints grant -> executes over /ws/agent
    const stageApproveRes = await fetch(`${baseUrl}/api/broker/requests/${stageReq.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(stageApproveRes.status, 200);
    assert.equal((await stageApproveRes.json()).request.status, 'EXECUTED');

    // Commit via Broker -> approve -> executed on real repo
    const commitQueueRes = await fetch(`${baseUrl}/api/git/commit`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: ws.id, message: 'Commit feature.js via Broker' })
    });
    assert.equal(commitQueueRes.status, 202);
    const commitReqId = (await commitQueueRes.json()).request.id;

    const commitApproveRes = await fetch(`${baseUrl}/api/broker/requests/${commitReqId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(commitApproveRes.status, 200);
    const commitExec = await commitApproveRes.json();
    assert.equal(commitExec.request.status, 'EXECUTED');
    assert.ok(commitExec.result.commit);

    const logAfter = await (await fetch(`${baseUrl}/api/git/log?workspaceId=${ws.id}&limit=5`, { headers: { Cookie: cookie } })).json();
    assert.equal(logAfter.commits.length, 2);
    assert.equal(logAfter.commits[0].subject, 'Commit feature.js via Broker');

    // HIGH-risk push requires step-up password on approve
    const pushQueueRes = await fetch(`${baseUrl}/api/git/push`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId: ws.id, remote: 'origin', branch: 'main' })
    });
    assert.equal(pushQueueRes.status, 202);
    const pushReqId = (await pushQueueRes.json()).request.id;

    const pushNoStepUp = await fetch(`${baseUrl}/api/broker/requests/${pushReqId}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({})
    });
    assert.equal(pushNoStepUp.status, 401);

    // LOCKDOWN posture blocks Git reads too
    posture = 'LOCKDOWN';
    const lockedStatus = await fetch(`${baseUrl}/api/git/status?workspaceId=${ws.id}`, { headers: { Cookie: cookie } });
    assert.equal(lockedStatus.status, 403);
  });
});
