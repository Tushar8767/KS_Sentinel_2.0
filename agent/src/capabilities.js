/**
 * KS Sentinel 2.0 — Local Sentinel Agent Capability Discovery Foundation
 * Module 4: Remote Machine Information
 *
 * Establishes the capability catalog abstraction.
 * Registers explicit, typed, read-only capabilities.
 *
 * STRICT SECURITY POLICY:
 * Future capabilities will be explicit, typed, policy-governed capabilities
 * mediated by the Execution Broker.
 * Under NO circumstances does this file or the agent provide generic
 * execute(command), runShell(), or arbitrary OS process execution.
 */

const FILE_CAPABILITIES = [
  {
    id: 'workspace.file.list',
    name: 'Workspace File List',
    version: '1.0.0',
    description: 'Safe, read-only directory listing bounded strictly to authorized workspace/project rootPath',
    enabled: true
  },
  {
    id: 'workspace.file.stat',
    name: 'Workspace File Stat',
    version: '1.0.0',
    description: 'Safe, read-only file/directory metadata inspection bounded to authorized rootPath',
    enabled: true
  },
  {
    id: 'workspace.file.read',
    name: 'Workspace File Read',
    version: '1.0.0',
    description: 'Safe, read-only text file content preview bounded to authorized rootPath with 2MB size limit',
    enabled: true
  }
];

const GIT_CAPABILITIES = [
  { id: 'workspace.git.status', name: 'Workspace Git Status', version: '1.0.0', description: 'Read-only Git repository status', enabled: true },
  { id: 'workspace.git.diff', name: 'Workspace Git Diff', version: '1.0.0', description: 'Read-only bounded Git diff inspection', enabled: true },
  { id: 'workspace.git.log', name: 'Workspace Git Log', version: '1.0.0', description: 'Read-only paginated Git commit history', enabled: true },
  { id: 'workspace.git.branches', name: 'Workspace Git Branches', version: '1.0.0', description: 'Read-only Git branch list', enabled: true },
  { id: 'workspace.git.remotes', name: 'Workspace Git Remotes', version: '1.0.0', description: 'Read-only Git remotes with credential redaction', enabled: true },
  { id: 'workspace.git.stage', name: 'Workspace Git Stage', version: '1.0.0', description: 'Stage validated non-sensitive repository paths', enabled: true },
  { id: 'workspace.git.unstage', name: 'Workspace Git Unstage', version: '1.0.0', description: 'Unstage validated repository paths', enabled: true },
  { id: 'workspace.git.commit', name: 'Workspace Git Commit', version: '1.0.0', description: 'Create Git commit in authorized repository', enabled: true },
  { id: 'workspace.git.branch.create', name: 'Workspace Git Branch Create', version: '1.0.0', description: 'Create Git branch in authorized repository', enabled: true },
  { id: 'workspace.git.checkout', name: 'Workspace Git Checkout', version: '1.0.0', description: 'Switch to existing local Git branch', enabled: true },
  { id: 'workspace.git.pull', name: 'Workspace Git Pull', version: '1.0.0', description: 'Fast-forward pull from configured Git remote', enabled: true },
  { id: 'workspace.git.push', name: 'Workspace Git Push', version: '1.0.0', description: 'Non-force push to configured Git remote', enabled: true }
];

const SYSTEM_CAPABILITIES = [
  { id: 'system.overview.read', name: 'System Overview Read', version: '1.0.0', description: 'Read-only host overview and live utilization snapshot', enabled: true },
  { id: 'system.cpu.read', name: 'System CPU Read', version: '1.0.0', description: 'Read-only host CPU model, core breakdown, and utilization', enabled: true },
  { id: 'system.memory.read', name: 'System Memory Read', version: '1.0.0', description: 'Read-only host RAM usage and capacity metrics', enabled: true },
  { id: 'system.storage.read', name: 'System Storage Read', version: '1.0.0', description: 'Read-only logical drive mounts and storage utilization', enabled: true },
  { id: 'system.network.read', name: 'System Network Read', version: '1.0.0', description: 'Read-only host network adapter and IP address inventory', enabled: true },
  { id: 'system.processes.list', name: 'System Processes List', version: '1.0.0', description: 'Read-only paginated host running process summary', enabled: true },
  { id: 'system.applications.list', name: 'System Applications List', version: '1.0.0', description: 'Read-only paginated installed application inventory', enabled: true },
  { id: 'system.services.list', name: 'System Services List', version: '1.0.0', description: 'Read-only paginated host operating system services status', enabled: true }
];

const PROJECT_CAPABILITIES = [
  { id: 'project.health.read', name: 'Project Health Read', version: '1.0.0', description: 'Read-only project health diagnostics (Git, dependencies, build, tests, environment, security hygiene)', enabled: true }
];

const SNAPSHOT_CAPABILITIES = [
  { id: 'workspace.snapshot.list', name: 'Workspace Snapshot List', version: '1.0.0', description: 'List read-only host recovery snapshots for authorized workspace root', enabled: true },
  { id: 'workspace.snapshot.diff', name: 'Workspace Snapshot Diff', version: '1.0.0', description: 'Compare stored snapshot checksums against live working tree', enabled: true },
  { id: 'workspace.snapshot.create', name: 'Workspace Snapshot Create', version: '1.0.0', description: 'Capture non-sensitive SHA-256 recovery snapshot before high-risk actions', enabled: true },
  { id: 'workspace.snapshot.keep', name: 'Workspace Snapshot Keep', version: '1.0.0', description: 'Mark recovery snapshot verified and kept', enabled: true },
  { id: 'workspace.snapshot.delete', name: 'Workspace Snapshot Delete', version: '1.0.0', description: 'Remove stored recovery snapshot cleanly', enabled: true },
  { id: 'workspace.snapshot.rollback', name: 'Workspace Snapshot Rollback', version: '1.0.0', description: 'Restore verified non-sensitive snapshot files back to authorized root', enabled: true }
];

class CapabilityRegistry {
  constructor(options = {}) {
    this.capabilities = new Map();

    // Module 4 Explicit Capability: Safe, Read-Only Machine Information
    this.registerCapability({
      id: 'machine.info.read',
      name: 'Machine Information Read',
      version: '1.0.0',
      description: 'Safe, read-only host platform, OS, CPU, memory, storage, and uptime metadata',
      enabled: true
    });

    if (options.includeFileCapabilities) {
      this.registerFileCapabilities();
    }
    if (options.includeGitCapabilities) {
      this.registerGitCapabilities();
    }
    if (options.includeSystemCapabilities) {
      this.registerSystemCapabilities();
    }
    if (options.includeProjectCapabilities) {
      this.registerProjectCapabilities();
    }
    if (options.includeSnapshotCapabilities) {
      this.registerSnapshotCapabilities();
    }
  }

  /**
   * Register Module 7A read-only filesystem capabilities.
   */
  registerFileCapabilities() {
    for (const cap of FILE_CAPABILITIES) {
      this.registerCapability(cap);
    }
    return this;
  }

  /**
   * Register Phase 4 P4-4 typed Git capabilities.
   */
  registerGitCapabilities() {
    for (const cap of GIT_CAPABILITIES) {
      this.registerCapability(cap);
    }
    return this;
  }

  /**
   * Register Module 14 read-only System Center capabilities.
   */
  registerSystemCapabilities() {
    for (const cap of SYSTEM_CAPABILITIES) {
      this.registerCapability(cap);
    }
    return this;
  }

  /**
   * Register Module 16 read-only Project Health capability.
   */
  registerProjectCapabilities() {
    for (const cap of PROJECT_CAPABILITIES) {
      this.registerCapability(cap);
    }
    return this;
  }

  /**
   * Register Module 17 Snapshot / Recovery capabilities.
   */
  registerSnapshotCapabilities() {
    for (const cap of SNAPSHOT_CAPABILITIES) {
      this.registerCapability(cap);
    }
    return this;
  }

  /**
   * Register a defined capability.
   */
  registerCapability(cap) {
    if (!cap || !cap.id) throw new Error('Capability must have an id');
    this.capabilities.set(cap.id, cap);
  }

  /**
   * Check if a capability is registered and enabled.
   */
  hasCapability(id) {
    const cap = this.capabilities.get(id);
    return Boolean(cap && cap.enabled);
  }

  /**
   * Return a read-only list of capability descriptors.
   */
  getCapabilityDescriptors() {
    const list = [];
    for (const [id, cap] of this.capabilities.entries()) {
      list.push({
        id,
        name: cap.name,
        version: cap.version,
        description: cap.description,
        enabled: Boolean(cap.enabled)
      });
    }
    return list;
  }

  /**
   * Number of registered capabilities.
   */
  get count() {
    return this.capabilities.size;
  }
}

module.exports = {
  CapabilityRegistry,
  FILE_CAPABILITIES,
  GIT_CAPABILITIES,
  SYSTEM_CAPABILITIES,
  PROJECT_CAPABILITIES,
  SNAPSHOT_CAPABILITIES
};
