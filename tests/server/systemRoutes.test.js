/**
 * KS Sentinel 2.0 — Gateway System Center REST & Policy Integration Tests
 * Module 14: System Center
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const { CapabilityRegistry } = require('../../agent/src/capabilities');
const { CapabilityServer } = require('../../agent/src/transport/capabilityServer');
const { SystemProvider } = require('../../agent/src/machine/systemProvider');
const { createIsolatedTestContext } = require('./testHelpers');

test('Server Gateway System Center Endpoints & Security Enforcement (Module 14)', async (t) => {
  let currentPosture = 'UNKNOWN';
  const ctx = await createIsolatedTestContext();
  ctx.app.locals.policyEngine.postureProvider = () => currentPosture;
  const baseUrl = ctx.baseUrl;
  const cookie = await ctx.loginAsOperator();

  const agentId = 'sys_center_agent';
  const registry = new CapabilityRegistry({ includeSystemCapabilities: true });
  const systemProvider = new SystemProvider({
    identity: { agentId, agentVersion: '2.0.0', protocolVersion: '1.0' },
    cpuSampleDelayMs: 15,
    collectors: {
      storage: async () => [
        { DeviceID: 'C:', VolumeName: 'OS', FileSystem: 'NTFS', DriveType: 3, Size: 500000000000, FreeSpace: 125000000000 }
      ],
      processes: async () => [
        { Id: 12, ProcessName: 'sentinel-worker', MemoryBytes: 42000000, CpuSeconds: 2.4, CommandLine: 'secret-token', Responding: true },
        { Id: 88, ProcessName: 'explorer', MemoryBytes: 98000000, CpuSeconds: 5.1, Responding: true }
      ],
      applications: async () => [
        { DisplayName: 'Git', DisplayVersion: '2.45.0', Publisher: 'The Git Development Community', InstallDate: '20260110' },
        { DisplayName: 'Node.js', DisplayVersion: '22.0.0', Publisher: 'OpenJS Foundation', InstallDate: '20260201' }
      ],
      services: async () => [
        { Name: 'SentinelAgent', DisplayName: 'KS Sentinel Agent', State: 'Running', StartType: 'Automatic' },
        { Name: 'Spooler', DisplayName: 'Print Spooler', State: 'Stopped', StartType: 'Manual' }
      ]
    }
  });

  const capServer = new CapabilityServer(agentId, registry, {
    agentSecret: ctx.testAgentSecret,
    systemProvider
  });
  const endpoint = await capServer.start(0);

  t.after(async () => {
    await capServer.stop();
    ctx.cleanup();
  });

  await t.test('Rejects unauthenticated requests across all /api/system endpoints', async () => {
    for (const sub of ['overview', 'cpu', 'memory', 'storage', 'network', 'processes', 'applications', 'services']) {
      const res = await fetch(`${baseUrl}/api/system/${sub}`);
      assert.equal(res.status, 401, `/api/system/${sub} must require authentication`);
    }
  });

  await t.test('Validates strict query schemas and rejects malformed/oversized inputs', async () => {
    const badLimit = await fetch(`${baseUrl}/api/system/processes?limit=501`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badLimit.status, 400);

    const badOffset = await fetch(`${baseUrl}/api/system/services?offset=-2`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badOffset.status, 400);

    const badExtra = await fetch(`${baseUrl}/api/system/cpu?cmd=whoami`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badExtra.status, 400);

    const badAgent = await fetch(`${baseUrl}/api/system/overview?agentId=../escape`, {
      headers: { Cookie: cookie }
    });
    assert.equal(badAgent.status, 400);
  });

  await t.test('Returns 409 AGENT_UNAVAILABLE before an agent registers', async () => {
    const res = await fetch(`${baseUrl}/api/system/overview`, {
      headers: { Cookie: cookie }
    });
    assert.equal(res.status, 409);
    const body = await res.json();
    assert.equal(body.code, 'AGENT_UNAVAILABLE');
  });

  await t.test('Dispatches all 8 read-only system capabilities via registered Agent and returns structured data', async () => {
    const regBody = JSON.stringify({
      agentId,
      agentName: 'System Center Test Host',
      agentVersion: '2.0.0',
      protocolVersion: '1.0',
      platform: 'win32',
      arch: 'x64',
      endpoint,
      capabilities: registry.getCapabilityDescriptors()
    });
    const regRes = await fetch(`${baseUrl}/api/agent/register`, {
      method: 'POST',
      headers: ctx.signAgentHeaders(agentId, '/api/agent/register', regBody),
      body: regBody
    });
    assert.equal(regRes.status, 200);

    for (const ep of ['overview', 'cpu', 'memory', 'storage', 'network']) {
      const res = await fetch(`${baseUrl}/api/system/${ep}?agentId=${agentId}`, {
        headers: { Cookie: cookie }
      });
      assert.equal(res.status, 200, `/api/system/${ep} expected 200`);
      const data = await res.json();
      assert.ok(data.collectedAt);
    }

    const procsRes = await fetch(`${baseUrl}/api/system/processes?agentId=${agentId}&limit=1`, {
      headers: { Cookie: cookie }
    });
    assert.equal(procsRes.status, 200);
    const procsData = await procsRes.json();
    assert.equal(procsData.total, 2);
    assert.equal(procsData.truncated, true);
    assert.equal(procsData.items[0].name, 'explorer');
    assert.equal(procsData.items[0].CommandLine, undefined);

    const appsRes = await fetch(`${baseUrl}/api/system/applications?agentId=${agentId}&search=Node`, {
      headers: { Cookie: cookie }
    });
    assert.equal(appsRes.status, 200);
    const appsData = await appsRes.json();
    assert.equal(appsData.filteredTotal, 1);
    assert.equal(appsData.items[0].name, 'Node.js');

    const svcRes = await fetch(`${baseUrl}/api/system/services?agentId=${agentId}&search=Sentinel`, {
      headers: { Cookie: cookie }
    });
    assert.equal(svcRes.status, 200);
    const svcData = await svcRes.json();
    assert.equal(svcData.filteredTotal, 1);
    assert.equal(svcData.items[0].state, 'Running');
  });

  await t.test('Policy Engine enforces Rakshak LOCKDOWN posture (permits overview summary only, blocks enumeration)', async () => {
    currentPosture = 'LOCKDOWN';

    const overviewRes = await fetch(`${baseUrl}/api/system/overview?agentId=${agentId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(overviewRes.status, 200);

    const procsRes = await fetch(`${baseUrl}/api/system/processes?agentId=${agentId}`, {
      headers: { Cookie: cookie }
    });
    assert.equal(procsRes.status, 403);
    const body = await procsRes.json();
    assert.equal(body.code, 'POLICY_DENIED');

    currentPosture = 'UNKNOWN';
  });
});
