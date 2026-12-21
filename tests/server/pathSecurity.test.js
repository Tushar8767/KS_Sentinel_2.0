/**
 * KS Sentinel 2.0 — Workspace Path Security & Symlink Escape Integration Tests
 * Phase 0 / SEC-PATH-01 & SEC-PATH-02
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createIsolatedTestContext } = require('./testHelpers');
const { LocalSentinelAgent } = require('../../agent/src/agent');

test('SEC-PATH-01 & SEC-PATH-02: Workspace Path Boundaries & Independent Agent Enforcement', async (t) => {
  const ctx = await createIsolatedTestContext();
  const cookie = await ctx.loginAsOperator();

  const tempParent = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-path-sec-'));
  const approvedRoot = path.join(tempParent, 'approved-workspace');
  const unapprovedRoot = path.join(tempParent, 'unapproved-folder');
  fs.mkdirSync(approvedRoot, { recursive: true });
  fs.mkdirSync(unapprovedRoot, { recursive: true });
  fs.writeFileSync(path.join(approvedRoot, 'allowed.txt'), 'inside allowed root');
  fs.writeFileSync(path.join(unapprovedRoot, 'secret.txt'), 'outside allowed root');

  const agent = new LocalSentinelAgent({
    gatewayUrl: ctx.baseUrl,
    agentId: 'path-sec-agent-01',
    agentSecret: ctx.testAgentSecret,
    allowedWorkspaceRoots: [approvedRoot],
    heartbeatIntervalMs: 60000
  });
  await agent.start();

  t.after(async () => {
    await agent.stop('path security tests done');
    ctx.cleanup();
    fs.rmSync(tempParent, { recursive: true, force: true });
  });

  await t.test('Gateway rejects drive roots, UNC paths, relative paths, and ADS in workspace rootPath', async () => {
    const badRoots = [
      'C:\\',
      'D:\\',
      '\\\\evil-server\\share\\folder',
      './relative/path',
      'D:\\projects\\folder:hiddenstream'
    ];

    for (const rootPath of badRoots) {
      const res = await fetch(`${ctx.baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ name: 'Bad Root WS', rootPath })
      });
      assert.equal(res.status, 400, `Expected 400 for rootPath: ${rootPath}`);
    }
  });

  await t.test('Gateway rejects projects whose rootPath escapes parent workspace rootPath', async () => {
    const wsRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Approved WS',
        rootPath: approvedRoot,
        agentId: 'path-sec-agent-01'
      })
    });
    assert.equal(wsRes.status, 201);
    const ws = await wsRes.json();

    const badProjRes = await fetch(`${ctx.baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        workspaceId: ws.id,
        name: 'Escaping Project',
        rootPath: unapprovedRoot
      })
    });
    assert.equal(badProjRes.status, 400);
  });

  await t.test('Agent independently rejects workspace rootPath outside ALLOWED_WORKSPACE_ROOTS even if Gateway has it stored', async () => {
    // Even if a workspace exists in Gateway store pointing to unapprovedRoot, Agent rejects it
    const rogueWs = ctx.wsStore.createWorkspace({
      name: 'Unapproved On Agent',
      rootPath: unapprovedRoot,
      agentId: 'path-sec-agent-01'
    });

    const listRes = await fetch(`${ctx.baseUrl}/api/files/list?workspaceId=${rogueWs.id}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(listRes.status, 403);
    const listErr = await listRes.json();
    assert.ok(listErr.message.includes('ALLOWED_WORKSPACE_ROOTS'));
  });

  await t.test('FileService rejects tampered project escaping parent workspace before reaching Agent', async () => {
    const ws = ctx.wsStore.createWorkspace({
      name: 'Parent WS',
      rootPath: approvedRoot,
      agentId: 'path-sec-agent-01'
    });

    // Simulate tampered persistence record bypassing ProjectStore.createProject
    ctx.projStore.projects.set('proj_tampered_escape', {
      id: 'proj_tampered_escape',
      workspaceId: ws.id,
      name: 'Tampered Escape',
      status: 'INACTIVE',
      rootPath: unapprovedRoot,
      metadata: {}
    });

    const res = await fetch(`${ctx.baseUrl}/api/files/list?workspaceId=${ws.id}&projectId=proj_tampered_escape`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 403);
    const data = await res.json();
    assert.ok(data.message.includes('escapes parent workspace'));
  });

  await t.test('Approved workspace allows reading allowed files while omitting/blocking external symlinks', async () => {
    let linkName = null;
    try {
      linkName = 'escape-file.txt';
      fs.symlinkSync(path.join(unapprovedRoot, 'secret.txt'), path.join(approvedRoot, linkName));
    } catch {
      try {
        linkName = 'escape-dir';
        fs.symlinkSync(unapprovedRoot, path.join(approvedRoot, linkName), 'junction');
      } catch {
        linkName = null;
      }
    }

    const wsRes = await fetch(`${ctx.baseUrl}/api/workspaces`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({
        name: 'Clean Approved WS',
        rootPath: approvedRoot,
        agentId: 'path-sec-agent-01'
      })
    });
    const ws = await wsRes.json();

    const listRes = await fetch(`${ctx.baseUrl}/api/files/list?workspaceId=${ws.id}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.deepEqual(listData.items.map((i) => i.name), ['allowed.txt']);

    if (linkName) {
      const statRes = await fetch(`${ctx.baseUrl}/api/files/stat?workspaceId=${ws.id}&filePath=${linkName}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(statRes.status, 403);
    }
  });
});
