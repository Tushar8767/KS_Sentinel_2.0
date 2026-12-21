/**
 * KS Sentinel 2.0 — Secure Gateway File Manager API Integration Tests
 * Module 7A: Read-Only Sandboxed File Manager
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  executeFileCapability,
  MAX_PREVIEW_BYTES
} = require('../../agent/src/filesystem/fileProvider');
const { createIsolatedTestContext } = require('./testHelpers');

test('Server Gateway Read-Only Filesystem Endpoints (Module 7A)', async (t) => {
  const ctx = await createIsolatedTestContext();
  const baseUrl = ctx.baseUrl;
  const cookie = await ctx.loginAsOperator();

  // Create isolated temporary workspace and project directories
  const testWsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-sentinel-gw-ws-'));
  const testProjDir = path.join(testWsDir, 'sample-project');
  fs.mkdirSync(testProjDir, { recursive: true });
  fs.mkdirSync(path.join(testProjDir, 'src'), { recursive: true });

  fs.writeFileSync(path.join(testWsDir, 'workspace-notes.txt'), 'Workspace level notes.\n');
  fs.writeFileSync(path.join(testProjDir, 'package.json'), JSON.stringify({ name: 'project-test', version: '2.0.0' }, null, 2));
  fs.writeFileSync(path.join(testProjDir, 'README.md'), '# Sample Project\nRead-only sandboxed file manager test.');
  fs.writeFileSync(path.join(testProjDir, 'src', 'app.js'), 'console.log("Gateway App");\n');

  const largeFilePath = path.join(testProjDir, 'oversized.txt');
  fs.writeFileSync(largeFilePath, Buffer.alloc(MAX_PREVIEW_BYTES + 4096, 'X'));

  let testWorkspaceId = null;
  let testProjectId = null;

  t.before(() => {
    ctx.registry.activeAgent = null;

    const ws = ctx.wsStore.createWorkspace({
      name: 'File Manager Test Workspace',
      rootPath: testWsDir,
      description: 'Test workspace for sandboxed file manager'
    });
    testWorkspaceId = ws.id;

    const proj = ctx.projStore.createProject({
      name: 'Sample Project',
      workspaceId: testWorkspaceId,
      rootPath: testProjDir,
      description: 'Test project for sandboxed file manager'
    });
    testProjectId = proj.id;
  });

  t.after(() => {
    ctx.cleanup();
    try {
      fs.rmSync(testWsDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  await t.test('GET /api/files/list returns 409 when Agent is unavailable or offline', async () => {
    const res = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 409);
    const data = await res.json();
    assert.ok(data.error);
    assert.ok(data.message.includes('unavailable') || data.message.includes('offline'));
  });

  await t.test('Connect Agent with Module 7A capabilities', async () => {
    const registrationPayload = {
      agentId: 'mod7_test_agent',
      agentName: 'Module 7 Test Sentinel Agent',
      agentVersion: '2.0.0',
      protocolVersion: '1.0',
      platform: process.platform,
      arch: process.arch,
      capabilities: [
        { id: 'machine.info.read', name: 'Machine Info Read', version: '1.0.0', enabled: true },
        { id: 'workspace.file.list', name: 'Workspace File List', version: '1.0.0', enabled: true },
        { id: 'workspace.file.stat', name: 'Workspace File Stat', version: '1.0.0', enabled: true },
        { id: 'workspace.file.read', name: 'Workspace File Read', version: '1.0.0', enabled: true }
      ]
    };

    const regBody = JSON.stringify(registrationPayload);
    const regRes = await fetch(`${baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders('mod7_test_agent', '/api/agent/register', regBody),
      body: regBody
    });
    assert.equal(regRes.status, 200);

    ctx.registry.setCapabilityHandler(async (capability, params) => {
      return executeFileCapability(capability, params, { allowedRoots: [testWsDir] });
    });
  });

  await t.test('GET /api/files/list returns directory listing for authorized workspace root', async () => {
    const res = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.ok(data.root);
    assert.equal(data.currentPath, '/');
    assert.ok(Array.isArray(data.items));

    const itemNames = data.items.map(i => i.name);
    assert.ok(itemNames.includes('sample-project'));
    assert.ok(itemNames.includes('workspace-notes.txt'));

    const firstItem = data.items[0];
    assert.equal(firstItem.type, 'directory');
    assert.equal(firstItem.name, 'sample-project');
  });

  await t.test('GET /api/files/list returns directory listing for scoped project root', async () => {
    const res = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.currentPath, '/');
    const itemNames = data.items.map(i => i.name);
    assert.ok(itemNames.includes('src'));
    assert.ok(itemNames.includes('package.json'));
    assert.ok(itemNames.includes('README.md'));
  });

  await t.test('GET /api/files/list returns 404 for unknown workspace', async () => {
    const res = await fetch(`${baseUrl}/api/files/list?workspaceId=unknown-ws-404`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 404);
  });

  await t.test('GET /api/files/list rejects path traversal attempts with 403', async () => {
    const res1 = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&subPath=../../Windows`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res1.status, 403);
    const data1 = await res1.json();
    assert.ok(data1.message.includes('outside') || data1.message.includes('escape'));

    const res2 = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&subPath=..%2f..%2f`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res2.status, 403);
  });

  await t.test('GET /api/files/stat returns sanitized metadata for file and directory', async () => {
    const fileRes = await fetch(`${baseUrl}/api/files/stat?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=package.json`, {
      headers: { Cookie: cookie }
    });
    assert.equal(fileRes.status, 200);
    const fileData = await fileRes.json();
    assert.equal(fileData.name, 'package.json');
    assert.equal(fileData.type, 'file');
    assert.equal(fileData.extension, '.json');
    assert.ok(fileData.size > 0);
    assert.ok(fileData.modifiedAt);

    const dirRes = await fetch(`${baseUrl}/api/files/stat?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=src`, {
      headers: { Cookie: cookie }
    });
    assert.equal(dirRes.status, 200);
    const dirData = await dirRes.json();
    assert.equal(dirData.name, 'src');
    assert.equal(dirData.type, 'directory');
  });

  await t.test('GET /api/files/stat returns 404 for non-existent file', async () => {
    const res = await fetch(`${baseUrl}/api/files/stat?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=missing.txt`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 404);
  });

  await t.test('GET /api/files/content returns file preview text content', async () => {
    const res = await fetch(`${baseUrl}/api/files/content?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=README.md`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.name, 'README.md');
    assert.equal(data.extension, '.md');
    assert.ok(data.content.includes('# Sample Project'));
  });

  await t.test('GET /api/files/content rejects oversized files with 413', async () => {
    const res = await fetch(`${baseUrl}/api/files/content?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=oversized.txt`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 413);
    const data = await res.json();
    assert.ok(data.message.includes('too large'));
  });

  await t.test('GET /api/files/content rejects traversal with 403', async () => {
    const res = await fetch(`${baseUrl}/api/files/content?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=../../Windows/System32/cmd.exe`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 403);
  });

  await t.test('SEC-FILE-01: Gateway File API blocks .env, .envrc, private keys, and .git while serving security/system and normal files', async () => {
    fs.mkdirSync(path.join(testProjDir, '.git'), { recursive: true });
    fs.mkdirSync(path.join(testProjDir, 'server', 'src', 'security'), { recursive: true });
    fs.writeFileSync(path.join(testProjDir, '.git', 'config'), '[core]');
    fs.writeFileSync(path.join(testProjDir, '.env'), 'AGENT_SECRET=secret');
    fs.writeFileSync(path.join(testProjDir, '.envrc'), 'export API_KEY=secret');
    fs.writeFileSync(path.join(testProjDir, 'api.key'), 'PRIVATE KEY');
    fs.writeFileSync(path.join(testProjDir, 'server', 'src', 'security', 'authService.js'), '// security service');

    const listRes = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    const names = listData.items.map((i) => i.name);
    assert.equal(names.includes('.env'), false);
    assert.equal(names.includes('.envrc'), false);
    assert.equal(names.includes('.git'), false);
    assert.equal(names.includes('api.key'), false);
    assert.ok(names.includes('README.md'));

    const secListRes = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&subPath=server/src/security`, {
      headers: { Cookie: cookie }
    });
    assert.equal(secListRes.status, 200);
    const secListData = await secListRes.json();
    assert.ok(secListData.items.some((i) => i.name === 'authService.js'));

    const secReadRes = await fetch(`${baseUrl}/api/files/content?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=server/src/security/authService.js`, {
      headers: { Cookie: cookie }
    });
    assert.equal(secReadRes.status, 200);

    for (const target of ['.env', '.envrc', '.git/config', 'api.key']) {
      const readRes = await fetch(`${baseUrl}/api/files/content?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&filePath=${encodeURIComponent(target)}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(readRes.status, 403, `Expected 403 for ${target}`);
    }
  });

  await t.test('P2-1: /api/files/list validates offset/limit and returns paginated metadata excluding sensitive files', async () => {
    const bulkDir = path.join(testProjDir, 'bulk');
    fs.mkdirSync(bulkDir, { recursive: true });
    fs.writeFileSync(path.join(bulkDir, '.env'), 'SECRET=1');
    for (let i = 0; i < 120; i++) {
      fs.writeFileSync(path.join(bulkDir, `item_${String(i).padStart(3, '0')}.txt`), 'ok');
    }

    const p1 = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&subPath=bulk`, {
      headers: { Cookie: cookie }
    });
    assert.equal(p1.status, 200);
    const d1 = await p1.json();
    assert.equal(d1.total, 120);
    assert.equal(d1.offset, 0);
    assert.equal(d1.limit, 100);
    assert.equal(d1.truncated, true);
    assert.equal(d1.items.length, 100);

    const p2 = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&subPath=bulk&offset=100&limit=50`, {
      headers: { Cookie: cookie }
    });
    assert.equal(p2.status, 200);
    const d2 = await p2.json();
    assert.equal(d2.total, 120);
    assert.equal(d2.offset, 100);
    assert.equal(d2.limit, 50);
    assert.equal(d2.truncated, false);
    assert.equal(d2.items.length, 20);

    for (const badQuery of ['limit=-1', 'limit=0', 'limit=1001', 'limit=abc', 'offset=-1', 'offset=1.5']) {
      const badRes = await fetch(`${baseUrl}/api/files/list?workspaceId=${testWorkspaceId}&projectId=${testProjectId}&subPath=bulk&${badQuery}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(badRes.status, 400, `Expected 400 for ${badQuery}`);
    }
  });

  await t.test('Security Boundary: Gateway fileService does not touch filesystem directly', () => {
    const serviceSource = fs.readFileSync(path.resolve(__dirname, '../../server/src/fileService.js'), 'utf8');

    assert.equal(serviceSource.includes("require('fs')"), false);
    assert.equal(serviceSource.includes('require("fs")'), false);
    assert.equal(serviceSource.includes("require('node:fs')"), false);
    assert.equal(serviceSource.includes("require('child_process')"), false);
    assert.equal(serviceSource.includes('require("child_process")'), false);
    assert.equal(serviceSource.includes("require('node:child_process')"), false);
  });
});
