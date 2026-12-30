/**
 * KS Sentinel 2.0 — Gateway Snapshot & Recovery Workflow Integration Tests
 * Module 17: Snapshots / Recovery
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { CapabilityRegistry } = require('../../agent/src/capabilities');
const { CapabilityServer } = require('../../agent/src/transport/capabilityServer');
const { createIsolatedTestContext } = require('./testHelpers');

test('Module 17: Gateway Snapshots Broker Approval, Diff & Step-Up Rollback', async (t) => {
  const ctx = await createIsolatedTestContext();
  const baseUrl = ctx.baseUrl;
  const cookie = await ctx.loginAsOperator();

  const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-m17-ws-'));
  const snapStoreDir = path.join(ctx.tmpDir, 'snapshots');
  fs.writeFileSync(path.join(wsRoot, 'index.js'), 'export const state = "healthy";\n');

  const agentId = 'm17_snap_agent';
  const registry = new CapabilityRegistry({ includeSnapshotCapabilities: true });
  const capServer = new CapabilityServer(agentId, registry, {
    agentSecret: ctx.testAgentSecret,
    allowedRoots: [wsRoot],
    snapshotRootDir: snapStoreDir
  });
  const endpoint = await capServer.start(0);

  let workspaceId = null;
  t.before(() => {
    const ws = ctx.wsStore.createWorkspace({
      name: 'Snapshot Test Workspace',
      rootPath: wsRoot,
      agentId
    });
    workspaceId = ws.id;
  });

  t.after(async () => {
    await capServer.stop();
    ctx.cleanup();
    fs.rmSync(wsRoot, { recursive: true, force: true });
  });

  await t.test('Rejects unauthenticated requests and malformed snapshotId/body schemas', async () => {
    assert.equal((await fetch(`${baseUrl}/api/snapshots`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/snapshots`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status, 401);

    assert.equal((await fetch(`${baseUrl}/api/snapshots/bad-id/diff?workspaceId=${workspaceId}`, { headers: { Cookie: cookie } })).status, 400);
    assert.equal((await fetch(`${baseUrl}/api/snapshots?workspaceId=${workspaceId}&extra=1`, { headers: { Cookie: cookie } })).status, 400);
  });

  await t.test('Executes full Snapshot -> Modify -> Verify Diff -> Step-Up Rollback workflow via Broker + Agent grants', async () => {
    const regBody = JSON.stringify({
      agentId,
      agentName: 'Snapshot Host',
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

    // 1. Enqueue Snapshot creation -> 202 PENDING_APPROVAL
    const createQueueRes = await fetch(`${baseUrl}/api/snapshots`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, label: 'Before risky edit', reason: 'Pre-edit backup' })
    });
    assert.equal(createQueueRes.status, 202);
    const createQueue = await createQueueRes.json();
    assert.equal(createQueue.requiresApproval, true);
    assert.equal(createQueue.request.capability, 'workspace.snapshot.create');

    // Approve snapshot creation in Broker -> executes on Agent with signed grant
    const approveCreateRes = await fetch(`${baseUrl}/api/broker/requests/${createQueue.request.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(approveCreateRes.status, 200);
    const created = await approveCreateRes.json();
    const snapshotId = created.result.snapshotId;
    assert.match(snapshotId, /^snap_/);

    // 2. List snapshots
    const listRes = await fetch(`${baseUrl}/api/snapshots?workspaceId=${workspaceId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.snapshots.length, 1);
    assert.equal(listData.snapshots[0].snapshotId, snapshotId);

    // 3. Modify working tree file & inspect diff
    fs.writeFileSync(path.join(wsRoot, 'index.js'), 'export const state = "corrupted";\n');
    const diffRes = await fetch(`${baseUrl}/api/snapshots/${snapshotId}/diff?workspaceId=${workspaceId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(diffRes.status, 200);
    const diffData = await diffRes.json();
    assert.deepEqual(diffData.modified, ['index.js']);
    assert.equal(diffData.totalChanges, 1);

    // 4. Queue HIGH-risk rollback -> 202 PENDING_APPROVAL + requireStepUp=true
    const rbQueueRes = await fetch(`${baseUrl}/api/snapshots/${snapshotId}/rollback`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId, removeAdded: false, reason: 'Restore working version' })
    });
    assert.equal(rbQueueRes.status, 202);
    const rbQueue = await rbQueueRes.json();
    assert.equal(rbQueue.request.riskTier, 'HIGH');
    assert.equal(rbQueue.request.requireStepUp, true);

    // Reject approval without step-up password (401/403)
    const noStepRes = await fetch(`${baseUrl}/api/broker/requests/${rbQueue.request.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(noStepRes.ok, false);

    // Approve with operator step-up password -> restores index.js cleanly
    const okStepRes = await fetch(`${baseUrl}/api/broker/requests/${rbQueue.request.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ stepUpPassword: ctx.testPassword })
    });
    assert.equal(okStepRes.status, 200);
    const rbResult = await okStepRes.json();
    assert.equal(rbResult.result.status, 'ROLLED_BACK');
    assert.equal(fs.readFileSync(path.join(wsRoot, 'index.js'), 'utf8'), 'export const state = "healthy";\n');

    // 5. Keep & Delete workflow
    const keepQueueRes = await fetch(`${baseUrl}/api/snapshots/${snapshotId}/keep`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId })
    });
    assert.equal(keepQueueRes.status, 202);
    const keepReq = (await keepQueueRes.json()).request;
    const approveKeep = await fetch(`${baseUrl}/api/broker/requests/${keepReq.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(approveKeep.status, 200);
    assert.equal((await approveKeep.json()).result.status, 'KEPT');

    const delQueueRes = await fetch(`${baseUrl}/api/snapshots/${snapshotId}?workspaceId=${workspaceId}`, {
      method: 'DELETE',
      headers: { Cookie: cookie }
    });
    assert.equal(delQueueRes.status, 202);
    const delReq = (await delQueueRes.json()).request;
    const approveDel = await fetch(`${baseUrl}/api/broker/requests/${delReq.id}/approve`, {
      method: 'POST',
      headers: { Cookie: cookie, 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(approveDel.status, 200);
    assert.equal((await approveDel.json()).result.deleted, true);
  });
});
