/**
 * KS Sentinel 2.0 — Read-Only Host System Provider
 * Module 14: System Center
 *
 * Collects structured, read-only host machine telemetry via Local Sentinel Agent:
 * - Overview, CPU, Memory, Network via native Node.js `os` APIs (zero subprocesses)
 * - Storage, Processes, Installed Applications, Services via hardened fixed-command
 *   `child_process.execFile(..., { shell: false })` with scrubbed environment and
 *   strict output validation/pagination (or POSIX/fs.statfs fallback)
 *
 * SECURITY GUARANTEES:
 * - NO arbitrary command execution or shell interpolation (`shell: false` always)
 * - NO query strings or user inputs ever interpolated into subprocess invocations
 * - NO process command-line arguments or environment variables exposed
 * - NO MAC addresses, packet inspection, credentials, or service control mutations
 */

const os = require('os');
const fs = require('fs');
const { execFile } = require('child_process');
const { getMachineInfo } = require('./machineInfo');

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;
const MAX_SEARCH_LEN = 100;
const DEFAULT_COMMAND_TIMEOUT_MS = 8000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
const CPU_MIN_DELTA_MS = 100;
const DEFAULT_CPU_SAMPLE_DELAY_MS = 120;

const SECRET_ENV_KEYS = [
  'AGENT_SECRET',
  'AGENT_CREDENTIALS',
  'AGENT_MASTER_KEY',
  'AUTH_PASSWORD',
  'AUTH_PASSWORD_HASH',
  'AUTH_USERNAME',
  'AI_API_KEY',
  'RAKSHAK_HMAC_SECRET'
];

const DRIVE_TYPE_LABELS = Object.freeze({
  0: 'Unknown',
  1: 'No Root Directory',
  2: 'Removable Disk',
  3: 'Local Fixed Disk',
  4: 'Network Drive',
  5: 'Compact Disc',
  6: 'RAM Disk'
});

const SYSTEM_CAPABILITIES = new Set([
  'machine.info.read',
  'system.overview.read',
  'system.cpu.read',
  'system.memory.read',
  'system.storage.read',
  'system.network.read',
  'system.processes.list',
  'system.applications.list',
  'system.services.list'
]);

function createSystemError(message, status = 400, code = 'SYSTEM_CAPABILITY_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function buildSafeEnv() {
  const env = { ...process.env };
  for (const key of SECRET_ENV_KEYS) {
    delete env[key];
  }
  return env;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultExecFileAsync(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        return reject(err);
      }
      resolve({ stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

function parseJsonArrayOutput(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === 'object') return [parsed];
  return [];
}

function parsePaginationParams(params = {}) {
  const rawOffset = params.offset !== undefined && params.offset !== null ? params.offset : 0;
  const rawLimit = params.limit !== undefined && params.limit !== null ? params.limit : DEFAULT_LIMIT;
  const offset = Number(rawOffset);
  const limit = Number(rawLimit);

  if (!Number.isInteger(offset) || offset < 0) {
    throw createSystemError('Invalid pagination offset; must be a non-negative integer.', 400, 'INVALID_PAGINATION');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw createSystemError(`Invalid pagination limit; must be an integer between 1 and ${MAX_LIMIT}.`, 400, 'INVALID_PAGINATION');
  }

  let search = '';
  if (params.search !== undefined && params.search !== null) {
    if (typeof params.search !== 'string') {
      throw createSystemError('Search parameter must be a string.', 400, 'INVALID_SEARCH');
    }
    search = params.search.trim();
    if (search.length > MAX_SEARCH_LEN) {
      throw createSystemError(`Search query exceeds ${MAX_SEARCH_LEN} characters.`, 400, 'INVALID_SEARCH');
    }
  }

  return { offset, limit, search };
}

function applySearchSortAndPaginate(items, { search, offset, limit, searchFields, comparator }) {
  const list = Array.isArray(items) ? [...items] : [];
  const total = list.length;

  let filtered = list;
  if (search) {
    const q = search.toLowerCase();
    filtered = list.filter((entry) =>
      searchFields.some((field) => {
        const val = entry && entry[field];
        return val !== undefined && val !== null && String(val).toLowerCase().includes(q);
      })
    );
  }

  if (typeof comparator === 'function') {
    filtered.sort(comparator);
  }

  const filteredTotal = filtered.length;
  const paged = filtered.slice(offset, offset + limit);
  const truncated = offset + paged.length < filteredTotal;

  return {
    items: paged,
    total,
    filteredTotal,
    offset,
    limit,
    truncated
  };
}

function computeCpuTotals(cpus) {
  return cpus.map((cpu, idx) => {
    const times = cpu?.times || {};
    const user = Number(times.user) || 0;
    const nice = Number(times.nice) || 0;
    const sys = Number(times.sys) || 0;
    const irq = Number(times.irq) || 0;
    const idle = Number(times.idle) || 0;
    const total = user + nice + sys + irq + idle;
    return {
      core: idx,
      model: String(cpu?.model || 'Unknown CPU').trim(),
      speedMHz: Number(cpu?.speed) || 0,
      idle,
      total
    };
  });
}

function computeCpuUtilization(prevSample, nextSample) {
  let totalDelta = 0;
  let idleDelta = 0;
  const perCore = [];

  const count = Math.min(prevSample.length, nextSample.length);
  for (let i = 0; i < count; i += 1) {
    const prev = prevSample[i];
    const next = nextSample[i];
    const coreTotal = Math.max(0, next.total - prev.total);
    const coreIdle = Math.max(0, next.idle - prev.idle);
    const usagePercent = coreTotal > 0
      ? Math.round(((coreTotal - coreIdle) / coreTotal) * 1000) / 10
      : 0;

    totalDelta += coreTotal;
    idleDelta += coreIdle;
    perCore.push({
      core: next.core,
      model: next.model,
      speedMHz: next.speedMHz,
      usagePercent
    });
  }

  const overallPercent = totalDelta > 0
    ? Math.round(((totalDelta - idleDelta) / totalDelta) * 1000) / 10
    : 0;

  return {
    usagePercent: overallPercent,
    perCore
  };
}

class SystemProvider {
  constructor(options = {}) {
    this.identity = options.identity || null;
    this.os = options.osModule || os;
    this.fs = options.fsModule || fs;
    this.platform = options.platform || (typeof this.os.platform === 'function' ? this.os.platform() : process.platform);
    this.execFileAsync = options.execFileFn || defaultExecFileAsync;
    this.collectors = options.collectors || {};
    this.cpuSampleDelayMs = Math.max(10, Number(options.cpuSampleDelayMs) || DEFAULT_CPU_SAMPLE_DELAY_MS);
    this.commandTimeoutMs = Math.max(1000, Number(options.commandTimeoutMs) || DEFAULT_COMMAND_TIMEOUT_MS);

    this._prevCpuSample = null;
    this._prevCpuSampleAt = 0;
    this._lastCpuReport = null;
  }

  async _runPowerShellJson(script) {
    const command = `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${script}`;
    const { stdout } = await this.execFileAsync(
      'powershell.exe',
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
      {
        shell: false,
        timeout: this.commandTimeoutMs,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
        env: buildSafeEnv()
      }
    );
    return parseJsonArrayOutput(stdout);
  }

  async getCpuInfo() {
    const now = Date.now();
    const rawCpus = this.os.cpus() || [];
    const currentSample = computeCpuTotals(rawCpus);

    let util;
    if (this._prevCpuSample && (now - this._prevCpuSampleAt) < CPU_MIN_DELTA_MS && this._lastCpuReport) {
      util = {
        usagePercent: this._lastCpuReport.usagePercent,
        perCore: this._lastCpuReport.perCore
      };
    } else if (this._prevCpuSample) {
      util = computeCpuUtilization(this._prevCpuSample, currentSample);
      this._prevCpuSample = currentSample;
      this._prevCpuSampleAt = now;
    } else {
      await delay(this.cpuSampleDelayMs);
      const secondRaw = this.os.cpus() || [];
      const secondSample = computeCpuTotals(secondRaw);
      util = computeCpuUtilization(currentSample, secondSample);
      this._prevCpuSample = secondSample;
      this._prevCpuSampleAt = Date.now();
    }

    const first = rawCpus[0];
    const report = {
      model: first && first.model ? String(first.model).trim() : 'Unknown CPU',
      coresCount: rawCpus.length,
      speedMHz: first && Number(first.speed) ? Number(first.speed) : 0,
      architecture: this.os.arch(),
      usagePercent: util.usagePercent,
      loadAverage: this.platform === 'win32' ? null : (typeof this.os.loadavg === 'function' ? this.os.loadavg() : null),
      perCore: util.perCore,
      collectedAt: new Date().toISOString()
    };
    this._lastCpuReport = report;
    return report;
  }

  async getMemoryInfo() {
    const totalBytes = Number(this.os.totalmem()) || 0;
    const freeBytes = Number(this.os.freemem()) || 0;
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
    const procMem = typeof process.memoryUsage === 'function' ? process.memoryUsage() : null;

    return {
      totalBytes,
      freeBytes,
      usedBytes,
      usagePercent,
      agentRssBytes: procMem ? Number(procMem.rss) || 0 : null,
      collectedAt: new Date().toISOString()
    };
  }

  async _collectRawStorage() {
    if (typeof this.collectors.storage === 'function') {
      return await this.collectors.storage();
    }
    if (this.platform === 'win32') {
      try {
        return await this._runPowerShellJson(
          '@(Get-CimInstance Win32_LogicalDisk | Select-Object DeviceID,VolumeName,FileSystem,DriveType,Size,FreeSpace) | ConvertTo-Json -Compress'
        );
      } catch {
        // Fall through to statfs single-root fallback
      }
    }

    const driveRoot = this.platform === 'win32' ? (process.cwd().substring(0, 3) || 'C:\\') : '/';
    if (this.fs.promises && typeof this.fs.promises.statfs === 'function') {
      const stat = await this.fs.promises.statfs(driveRoot);
      const totalBytes = Number(stat.bsize) * Number(stat.blocks);
      const freeBytes = Number(stat.bsize) * Number(stat.bavail);
      return [{
        DeviceID: driveRoot,
        VolumeName: 'Primary Volume',
        FileSystem: null,
        DriveType: 3,
        Size: totalBytes,
        FreeSpace: freeBytes
      }];
    }
    return [];
  }

  async getStorageInfo() {
    const rawDrives = await this._collectRawStorage();
    const drives = (Array.isArray(rawDrives) ? rawDrives : []).map((d) => {
      const mount = String(d.mount || d.DeviceID || d.deviceId || '').trim();
      const totalBytes = Math.max(0, Number(d.totalBytes ?? d.Size ?? d.size) || 0);
      const freeBytes = Math.max(0, Number(d.freeBytes ?? d.FreeSpace ?? d.freeSpace) || 0);
      const usedBytes = Math.max(0, totalBytes - freeBytes);
      const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;
      const driveTypeCode = Number(d.DriveType ?? d.driveTypeCode ?? 3);

      return {
        mount: mount && this.platform === 'win32' && /^[A-Za-z]:$/.test(mount) ? `${mount}\\` : mount,
        label: String(d.label || d.VolumeName || '').trim() || null,
        fileSystem: String(d.fileSystem || d.FileSystem || '').trim() || null,
        driveType: d.driveType || DRIVE_TYPE_LABELS[driveTypeCode] || 'Unknown',
        totalBytes,
        usedBytes,
        freeBytes,
        usagePercent
      };
    }).filter((d) => Boolean(d.mount));

    const fixedDrives = drives.filter((d) => d.driveType === 'Local Fixed Disk' && d.totalBytes > 0);
    const summaryPool = fixedDrives.length > 0 ? fixedDrives : drives.filter((d) => d.totalBytes > 0);
    const totalBytes = summaryPool.reduce((acc, d) => acc + d.totalBytes, 0);
    const freeBytes = summaryPool.reduce((acc, d) => acc + d.freeBytes, 0);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const usagePercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0;

    return {
      drives,
      totalBytes,
      usedBytes,
      freeBytes,
      usagePercent,
      collectedAt: new Date().toISOString()
    };
  }

  async getNetworkInfo() {
    const rawIfaces = this.os.networkInterfaces() || {};
    const adapters = [];

    for (const [name, addrs] of Object.entries(rawIfaces)) {
      if (!Array.isArray(addrs) || addrs.length === 0) continue;
      // Exclude MACs intentionally to match Module 4 privacy policy
      const cleanAddrs = addrs.map((addr) => ({
        family: addr.family === 4 || addr.family === 'IPv4' ? 'IPv4' : (addr.family === 6 || addr.family === 'IPv6' ? 'IPv6' : String(addr.family || 'Unknown')),
        address: String(addr.address || ''),
        netmask: addr.netmask ? String(addr.netmask) : null,
        cidr: addr.cidr ? String(addr.cidr) : null,
        internal: Boolean(addr.internal)
      })).filter((a) => Boolean(a.address));

      if (cleanAddrs.length === 0) continue;
      const internalOnly = cleanAddrs.every((a) => a.internal);
      adapters.push({
        name,
        internal: internalOnly,
        addresses: cleanAddrs
      });
    }

    adapters.sort((a, b) => {
      if (a.internal !== b.internal) return a.internal ? 1 : -1;
      return a.name.localeCompare(b.name);
    });

    return {
      adapters,
      externalCount: adapters.filter((a) => !a.internal).length,
      collectedAt: new Date().toISOString()
    };
  }

  async getOverview() {
    const base = getMachineInfo(this.identity);
    const [cpu, memory] = await Promise.all([
      this.getCpuInfo(),
      this.getMemoryInfo()
    ]);

    return {
      ...base,
      cpu: {
        ...base.cpu,
        usagePercent: cpu.usagePercent
      },
      memory: {
        ...base.memory,
        usagePercent: memory.usagePercent
      },
      collectedAt: new Date().toISOString()
    };
  }

  async _collectRawProcesses() {
    if (typeof this.collectors.processes === 'function') {
      return await this.collectors.processes();
    }
    if (this.platform === 'win32') {
      return await this._runPowerShellJson(
        "@(Get-Process | Select-Object Id,ProcessName,@{n='MemoryBytes';e={[int64]$_.WorkingSet64}},@{n='CpuSeconds';e={if($null -ne $_.CPU){[math]::Round([double]$_.CPU,2)}else{0}}},Responding) | ConvertTo-Json -Compress"
      );
    }

    const { stdout } = await this.execFileAsync(
      'ps',
      ['-eo', 'pid=,comm=,rss=,state='],
      {
        shell: false,
        timeout: this.commandTimeoutMs,
        maxBuffer: MAX_BUFFER_BYTES,
        env: buildSafeEnv()
      }
    );
    return stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const parts = line.split(/\s+/);
        const pid = Number.parseInt(parts[0], 10);
        const name = parts[1] || 'unknown';
        const rssKb = Number.parseInt(parts[2], 10) || 0;
        const state = parts[3] || 'running';
        return {
          Id: pid,
          ProcessName: name,
          MemoryBytes: rssKb * 1024,
          CpuSeconds: 0,
          Responding: state !== 'Z'
        };
      });
  }

  async listProcesses(params = {}) {
    const pagination = parsePaginationParams(params);
    const raw = await this._collectRawProcesses();
    const normalized = (Array.isArray(raw) ? raw : []).map((p) => ({
      pid: Number(p.pid ?? p.Id ?? 0),
      name: String(p.name ?? p.ProcessName ?? 'unknown').trim(),
      memoryBytes: Math.max(0, Number(p.memoryBytes ?? p.MemoryBytes ?? 0) || 0),
      cpuSeconds: Math.max(0, Number(p.cpuSeconds ?? p.CpuSeconds ?? 0) || 0),
      state: p.state
        ? String(p.state)
        : (p.Responding === false ? 'Not Responding' : 'Running')
    })).filter((p) => Number.isInteger(p.pid) && p.pid >= 0 && Boolean(p.name));

    const page = applySearchSortAndPaginate(normalized, {
      ...pagination,
      searchFields: ['name', 'pid', 'state'],
      comparator: (a, b) => (b.memoryBytes - a.memoryBytes) || (a.pid - b.pid)
    });

    return {
      ...page,
      collectedAt: new Date().toISOString()
    };
  }

  async _collectRawApplications() {
    if (typeof this.collectors.applications === 'function') {
      return await this.collectors.applications();
    }
    if (this.platform === 'win32') {
      return await this._runPowerShellJson(
        "$paths=@('HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'); @(Get-ItemProperty $paths -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName } | Select-Object DisplayName,DisplayVersion,Publisher,InstallDate) | ConvertTo-Json -Compress"
      );
    }
    throw createSystemError('Installed application enumeration is currently supported on Windows hosts.', 501, 'UNSUPPORTED_PLATFORM');
  }

  async listApplications(params = {}) {
    const pagination = parsePaginationParams(params);
    const raw = await this._collectRawApplications();

    const seen = new Set();
    const normalized = [];
    for (const app of (Array.isArray(raw) ? raw : [])) {
      const name = String(app.name ?? app.DisplayName ?? '').trim();
      if (!name) continue;
      const version = String(app.version ?? app.DisplayVersion ?? '').trim() || null;
      const publisher = String(app.publisher ?? app.Publisher ?? '').trim() || null;
      const installDate = String(app.installDate ?? app.InstallDate ?? '').trim() || null;
      const dedupeKey = `${name.toLowerCase()}|${(version || '').toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      normalized.push({ name, version, publisher, installDate });
    }

    const page = applySearchSortAndPaginate(normalized, {
      ...pagination,
      searchFields: ['name', 'publisher', 'version'],
      comparator: (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    });

    return {
      ...page,
      collectedAt: new Date().toISOString()
    };
  }

  async _collectRawServices() {
    if (typeof this.collectors.services === 'function') {
      return await this.collectors.services();
    }
    if (this.platform === 'win32') {
      return await this._runPowerShellJson(
        "@(Get-Service | Select-Object Name,DisplayName,@{n='State';e={$_.Status.ToString()}},@{n='StartType';e={$_.StartType.ToString()}}) | ConvertTo-Json -Compress"
      );
    }
    throw createSystemError('Host service enumeration is currently supported on Windows hosts.', 501, 'UNSUPPORTED_PLATFORM');
  }

  async listServices(params = {}) {
    const pagination = parsePaginationParams(params);
    const raw = await this._collectRawServices();
    const normalized = (Array.isArray(raw) ? raw : []).map((svc) => ({
      name: String(svc.name ?? svc.Name ?? '').trim(),
      displayName: String(svc.displayName ?? svc.DisplayName ?? svc.name ?? svc.Name ?? '').trim(),
      state: String(svc.state ?? svc.State ?? 'Unknown').trim(),
      startType: String(svc.startType ?? svc.StartType ?? 'Unknown').trim()
    })).filter((s) => Boolean(s.name));

    const page = applySearchSortAndPaginate(normalized, {
      ...pagination,
      searchFields: ['name', 'displayName', 'state', 'startType'],
      comparator: (a, b) => (a.displayName || a.name).localeCompare(b.displayName || b.name, undefined, { sensitivity: 'base' })
    });

    return {
      ...page,
      collectedAt: new Date().toISOString()
    };
  }

  async execute(capability, params = {}) {
    switch (capability) {
      case 'machine.info.read':
      case 'system.overview.read':
        return await this.getOverview();
      case 'system.cpu.read':
        return await this.getCpuInfo();
      case 'system.memory.read':
        return await this.getMemoryInfo();
      case 'system.storage.read':
        return await this.getStorageInfo();
      case 'system.network.read':
        return await this.getNetworkInfo();
      case 'system.processes.list':
        return await this.listProcesses(params || {});
      case 'system.applications.list':
        return await this.listApplications(params || {});
      case 'system.services.list':
        return await this.listServices(params || {});
      default:
        throw createSystemError(`Unsupported system capability: ${capability}`, 400, 'UNKNOWN_SYSTEM_CAPABILITY');
    }
  }
}

async function executeSystemCapability(capability, params = {}, options = {}) {
  const provider = options.systemProvider || new SystemProvider(options);
  return await provider.execute(capability, params);
}

module.exports = {
  SystemProvider,
  executeSystemCapability,
  SYSTEM_CAPABILITIES,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  parsePaginationParams,
  applySearchSortAndPaginate,
  computeCpuTotals,
  computeCpuUtilization
};
