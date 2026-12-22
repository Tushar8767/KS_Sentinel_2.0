/**
 * KS Sentinel 2.0 — Agent System Provider & Capabilities Tests
 * Module 14: System Center
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');

const { CapabilityRegistry, SYSTEM_CAPABILITIES } = require('../src/capabilities');
const { GrantVerifier, isReadOnlyCapability } = require('../src/security/grantVerifier');
const { AgentIdentity } = require('../src/identity');
const { AgentWsClient } = require('../src/transport/agentWsClient');
const {
  SystemProvider,
  executeSystemCapability,
  MAX_LIMIT
} = require('../src/machine/systemProvider');

test('Module 14: Agent SystemProvider, Capabilities & Security Guards', async (t) => {
  await t.test('CapabilityRegistry preserves default count=1 and adds 8 system capabilities with includeSystemCapabilities', () => {
    const baseReg = new CapabilityRegistry();
    assert.equal(baseReg.count, 1);

    const sysReg = new CapabilityRegistry({ includeSystemCapabilities: true });
    assert.equal(sysReg.count, 1 + SYSTEM_CAPABILITIES.length);
    for (const cap of SYSTEM_CAPABILITIES) {
      assert.equal(sysReg.hasCapability(cap.id), true);
      assert.equal(isReadOnlyCapability(cap.id), true);
    }

    const verifier = new GrantVerifier('test-agent-secret-value-1234567890', {
      expectedAgentId: 'sys-agent-1'
    });
    for (const cap of SYSTEM_CAPABILITIES) {
      const check = verifier.assertGrantForCapability(cap.id, {}, null);
      assert.equal(check.ok, true);
      assert.equal(check.readOnly, true);
    }
  });

  await t.test('SystemProvider computes deterministic CPU delta, Memory, and Network (zero MAC leakage)', async () => {
    let call = 0;
    const mockOs = {
      arch: () => 'x64',
      platform: () => 'win32',
      cpus: () => {
        call += 1;
        if (call === 1) {
          return [
            { model: 'Test CPU', speed: 3200, times: { user: 100, nice: 0, sys: 0, irq: 0, idle: 900 } },
            { model: 'Test CPU', speed: 3200, times: { user: 200, nice: 0, sys: 0, irq: 0, idle: 800 } }
          ];
        }
        // Core 0: +50 user, +50 idle -> 50% busy
        // Core 1: +25 user, +75 idle -> 25% busy
        // Overall: +75 busy / 200 total -> 37.5%
        return [
          { model: 'Test CPU', speed: 3200, times: { user: 150, nice: 0, sys: 0, irq: 0, idle: 950 } },
          { model: 'Test CPU', speed: 3200, times: { user: 225, nice: 0, sys: 0, irq: 0, idle: 875 } }
        ];
      },
      totalmem: () => 16 * 1024 * 1024 * 1024,
      freemem: () => 4 * 1024 * 1024 * 1024,
      networkInterfaces: () => ({
        Loopback: [
          { address: '127.0.0.1', family: 'IPv4', internal: true, mac: '00:00:00:00:00:00', netmask: '255.0.0.0' }
        ],
        Ethernet0: [
          { address: '192.168.10.25', family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff', cidr: '192.168.10.25/24' }
        ]
      })
    };

    const provider = new SystemProvider({
      osModule: mockOs,
      cpuSampleDelayMs: 15
    });

    const cpu = await provider.getCpuInfo();
    assert.equal(cpu.model, 'Test CPU');
    assert.equal(cpu.coresCount, 2);
    assert.equal(cpu.usagePercent, 37.5);
    assert.equal(cpu.perCore[0].usagePercent, 50);
    assert.equal(cpu.perCore[1].usagePercent, 25);

    const mem = await provider.getMemoryInfo();
    assert.equal(mem.totalBytes, 16 * 1024 * 1024 * 1024);
    assert.equal(mem.usedBytes, 12 * 1024 * 1024 * 1024);
    assert.equal(mem.usagePercent, 75);

    const net = await provider.getNetworkInfo();
    assert.equal(net.externalCount, 1);
    assert.equal(net.adapters[0].name, 'Ethernet0');
    assert.equal(net.adapters[1].name, 'Loopback');
    assert.equal(net.adapters[0].addresses[0].mac, undefined);
  });

  await t.test('Storage normalization + fs.statfs fallback + secret-stripped Process/App/Service pagination', async () => {
    const provider = new SystemProvider({
      platform: 'win32',
      collectors: {
        storage: async () => [
          { DeviceID: 'C:', VolumeName: 'System', FileSystem: 'NTFS', DriveType: 3, Size: 2000, FreeSpace: 500 },
          { DeviceID: 'D:', VolumeName: 'Data', FileSystem: 'NTFS', DriveType: 3, Size: 4000, FreeSpace: 3000 }
        ],
        processes: async () => [
          { Id: 101, ProcessName: 'node', MemoryBytes: 5000000, CpuSeconds: 1.5, CommandLine: 'node --secret=xyz', EnvironmentVariables: { SECRET: 'bad' } },
          { Id: 202, ProcessName: 'code', MemoryBytes: 25000000, CpuSeconds: 12.1, Responding: true },
          { Id: 303, ProcessName: 'notepad', MemoryBytes: 1000000, CpuSeconds: 0.1, Responding: false }
        ],
        applications: async () => [
          { DisplayName: 'Zulu Tool', DisplayVersion: '1.0', Publisher: 'Acme', InstallDate: '20260101' },
          { DisplayName: 'Alpha App', DisplayVersion: '2.1', Publisher: 'Sentinel' },
          { DisplayName: 'Alpha App', DisplayVersion: '2.1', Publisher: 'Sentinel' }
        ],
        services: async () => [
          { Name: 'wuauserv', DisplayName: 'Windows Update', State: 'Running', StartType: 'Manual' },
          { Name: 'BITS', DisplayName: 'Background Intelligent Transfer Service', State: 'Stopped', StartType: 'Manual' }
        ]
      }
    });

    const storage = await provider.getStorageInfo();
    assert.equal(storage.drives.length, 2);
    assert.equal(storage.drives[0].mount, 'C:\\');
    assert.equal(storage.totalBytes, 6000);
    assert.equal(storage.freeBytes, 3500);
    assert.equal(storage.usedBytes, 2500);

    const procs = await provider.listProcesses({ offset: 0, limit: 2 });
    assert.equal(procs.total, 3);
    assert.equal(procs.filteredTotal, 3);
    assert.equal(procs.truncated, true);
    assert.equal(procs.items.length, 2);
    assert.equal(procs.items[0].name, 'code'); // sorted by memoryBytes desc
    assert.equal(procs.items[1].CommandLine, undefined);
    assert.equal(procs.items[1].EnvironmentVariables, undefined);

    const procSearch = await provider.listProcesses({ search: 'notepad' });
    assert.equal(procSearch.total, 3);
    assert.equal(procSearch.filteredTotal, 1);
    assert.equal(procSearch.items[0].state, 'Not Responding');

    const apps = await provider.listApplications({});
    assert.equal(apps.total, 2); // duplicate Alpha App 2.1 collapsed
    assert.equal(apps.items[0].name, 'Alpha App');
    assert.equal(apps.items[1].name, 'Zulu Tool');

    const svcs = await provider.listServices({ search: 'Transfer' });
    assert.equal(svcs.total, 2);
    assert.equal(svcs.filteredTotal, 1);
    assert.equal(svcs.items[0].name, 'BITS');
  });

  await t.test('Rejects invalid pagination, long search strings, and unknown capabilities fail-closed', async () => {
    const provider = new SystemProvider({
      collectors: {
        processes: async () => []
      }
    });

    await assert.rejects(
      () => provider.listProcesses({ offset: -1 }),
      (err) => err.status === 400 && err.code === 'INVALID_PAGINATION'
    );
    await assert.rejects(
      () => provider.listProcesses({ limit: MAX_LIMIT + 1 }),
      (err) => err.status === 400 && err.code === 'INVALID_PAGINATION'
    );
    await assert.rejects(
      () => provider.listProcesses({ search: 'a'.repeat(101) }),
      (err) => err.status === 400 && err.code === 'INVALID_SEARCH'
    );
    await assert.rejects(
      () => executeSystemCapability('system.exec.shell', {}, { systemProvider: provider }),
      (err) => err.status === 400 && err.code === 'UNKNOWN_SYSTEM_CAPABILITY'
    );
  });

  await t.test('AgentWsClient routes system.* and machine.info.read cleanly through SystemProvider', async () => {
    const identity = new AgentIdentity({ agentId: 'ws-sys-agent' });
    const registry = new CapabilityRegistry({ includeSystemCapabilities: true });
    const customProvider = new SystemProvider({
      identity,
      osModule: {
        ...os,
        cpus: () => [
          { model: 'WS Mock CPU', speed: 3000, times: { user: 100, nice: 0, sys: 0, irq: 0, idle: 900 } }
        ]
      },
      cpuSampleDelayMs: 10
    });
    const client = new AgentWsClient(
      { gatewayUrl: 'http://127.0.0.1:5000', agentSecret: 'ws-test-secret-0123456789abcdef' },
      identity,
      registry,
      { systemProvider: customProvider }
    );

    const sent = [];
    const fakeWs = {
      readyState: 1,
      send: (str) => sent.push(JSON.parse(str))
    };

    await client.handleMessage(fakeWs, JSON.stringify({
      type: 'capability.request',
      requestId: '11111111-1111-4111-8111-111111111111',
      agentId: 'ws-sys-agent',
      capability: 'system.cpu.read',
      params: {}
    }));

    assert.equal(sent.length, 1);
    assert.equal(sent[0].success, true);
    assert.equal(sent[0].data.model, 'WS Mock CPU');
    assert.equal(sent[0].data.coresCount, 1);
  });

  await t.test('Live host Windows smoke check: Overview, Storage, Processes, Services, Applications succeed cleanly', async () => {
    if (process.platform !== 'win32') return;
    const liveProvider = new SystemProvider({ cpuSampleDelayMs: 60 });

    const [overview, storage, procs, apps, svcs] = await Promise.all([
      liveProvider.getOverview(),
      liveProvider.getStorageInfo(),
      liveProvider.listProcesses({ limit: 5 }),
      liveProvider.listApplications({ limit: 5 }),
      liveProvider.listServices({ limit: 5 })
    ]);

    assert.equal(typeof overview.machine.hostname, 'string');
    assert.ok(overview.cpu.cores >= 1);
    assert.ok(storage.drives.length >= 1);
    assert.ok(procs.items.length >= 1 && procs.items.length <= 5);
    assert.equal(procs.items[0].CommandLine, undefined);
    assert.ok(svcs.items.length >= 1 && svcs.items.length <= 5);
    assert.ok(Array.isArray(apps.items));
  });
});
