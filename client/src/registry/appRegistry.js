/**
 * KS Sentinel 2.0 — Centralized Application Registry
 * Module 1: Web OS Shell
 *
 * All shell applications are registered here.
 * Future modules add apps by pushing entries to this registry.
 * The Window Manager and Dock read from this registry — no hardcoded app logic.
 */

import { lazy } from 'react';

const Dashboard = lazy(() => import('../apps/dashboard/Dashboard'));
const SentinelHome = lazy(() => import('../apps/SentinelHome'));
const SystemOverview = lazy(() => import('../apps/SystemOverview'));
const DemoApp = lazy(() => import('../apps/DemoApp'));
const WorkspaceManager = lazy(() => import('../apps/workspace/WorkspaceManager'));
const ProjectManager = lazy(() => import('../apps/projects/ProjectManager'));
const FileManager = lazy(() => import('../apps/files/FileManager'));
const PolicyBrokerCenter = lazy(() => import('../apps/broker/PolicyBrokerCenter'));
const MachineManager = lazy(() => import('../apps/machines/MachineManager'));
const GitCenter = lazy(() => import('../apps/git/GitCenter'));
const AICenter = lazy(() => import('../apps/ai/AICenter'));
const SystemCenter = lazy(() => import('../apps/system/SystemCenter'));
const ActivityCenter = lazy(() => import('../apps/activity/ActivityCenter'));
const ProjectHealth = lazy(() => import('../apps/health/ProjectHealth'));
const SnapshotManager = lazy(() => import('../apps/snapshots/SnapshotManager'));

export const appRegistry = [
  {
    id: 'file-manager',
    name: 'File Manager',
    icon: '📁',
    group: 'workspace',
    component: FileManager,
    defaultWidth: 880,
    defaultHeight: 600,
    minWidth: 640,
    minHeight: 420,
    description: 'Read-only sandboxed filesystem browser for authorized workspaces and projects',
  },
  {
    id: 'workspace-manager',
    name: 'Workspaces',
    icon: '⧉',
    group: 'workspace',
    component: WorkspaceManager,
    defaultWidth: 800,
    defaultHeight: 540,
    minWidth: 520,
    minHeight: 380,
    description: 'Sentinel Workspace management, local host root binding, and agent association',
  },
  {
    id: 'project-manager',
    name: 'Projects',
    icon: '◲',
    group: 'workspace',
    component: ProjectManager,
    defaultWidth: 800,
    defaultHeight: 540,
    minWidth: 500,
    minHeight: 360,
    description: 'Sentinel Project lifecycle, workspace development units, and logical host bindings',
  },
  {
    id: 'project-health',
    name: 'Project Health',
    icon: '✚',
    group: 'workspace',
    component: ProjectHealth,
    defaultWidth: 860,
    defaultHeight: 580,
    minWidth: 480,
    minHeight: 360,
    description: 'Read-only project diagnostics (Git, dependencies, build, tests, environment, security) with AI explanation',
  },
  {
    id: 'snapshot-manager',
    name: 'Snapshots',
    icon: '↺',
    group: 'workspace',
    component: SnapshotManager,
    defaultWidth: 860,
    defaultHeight: 580,
    minWidth: 480,
    minHeight: 360,
    description: 'Pre-action recovery snapshots, live working-tree diffs, and step-up rollback verification',
  },
  {
    id: 'dashboard',
    name: 'Dashboard',
    icon: '⊞',
    group: 'workspace',
    component: Dashboard,
    defaultWidth: 840,
    defaultHeight: 580,
    minWidth: 480,
    minHeight: 360,
    description: 'Operational overview and control console for KS Sentinel',
  },
  {
    id: 'broker-policy',
    name: 'Policy & Broker',
    icon: '⛨',
    group: 'control',
    component: PolicyBrokerCenter,
    defaultWidth: 860,
    defaultHeight: 580,
    minWidth: 500,
    minHeight: 380,
    description: 'Policy Engine rules, step-up mode control, and Execution Broker approval queue',
  },
  {
    id: 'machine-manager',
    name: 'Machines',
    icon: '◫',
    group: 'control',
    component: MachineManager,
    defaultWidth: 820,
    defaultHeight: 540,
    minWidth: 500,
    minHeight: 360,
    description: 'Multi-machine agent status, telemetry selector, enrollment, and revocation',
  },
  {
    id: 'git-center',
    name: 'Git Center',
    icon: '⎇',
    group: 'control',
    component: GitCenter,
    defaultWidth: 860,
    defaultHeight: 580,
    minWidth: 520,
    minHeight: 380,
    description: 'Broker-gated host Git status, diffs, logs, branches, commits, and remote sync',
  },
  {
    id: 'ai-center',
    name: 'AI Center',
    icon: '✦',
    group: 'control',
    component: AICenter,
    defaultWidth: 840,
    defaultHeight: 560,
    minWidth: 500,
    minHeight: 380,
    description: 'Gateway-side AI workspace assistant with policy-gated context and Broker proposals',
  },
  {
    id: 'system-center',
    name: 'System Center',
    icon: '◎',
    group: 'control',
    component: SystemCenter,
    defaultWidth: 880,
    defaultHeight: 580,
    minWidth: 480,
    minHeight: 360,
    description: 'Live host CPU, Memory, Storage, Network, Processes, Applications, and Services',
  },
  {
    id: 'activity-center',
    name: 'Activity Center',
    icon: '⏱',
    group: 'control',
    component: ActivityCenter,
    defaultWidth: 880,
    defaultHeight: 580,
    minWidth: 480,
    minHeight: 360,
    description: 'Unified chronological timeline across system, Git, workspace, AI, security, machine, and agent events',
  },
  {
    id: 'sentinel-home',
    name: 'Sentinel Home',
    icon: '⌂',
    group: 'system',
    component: SentinelHome,
    defaultWidth: 650,
    defaultHeight: 480,
    minWidth: 400,
    minHeight: 300,
    description: 'KS Sentinel 2.0 Welcome & System Overview',
  },
  {
    id: 'system-overview',
    name: 'System Overview',
    icon: '◎',
    group: 'system',
    dockHidden: true,
    component: SystemOverview,
    defaultWidth: 600,
    defaultHeight: 420,
    minWidth: 380,
    minHeight: 280,
    description: 'System status and live host machine telemetry',
  },
  {
    id: 'demo-app',
    name: 'Demo Application',
    icon: '◈',
    group: 'system',
    dockHidden: true,
    component: DemoApp,
    defaultWidth: 500,
    defaultHeight: 400,
    minWidth: 320,
    minHeight: 240,
    description: 'Architecture proof and window control demonstration',
  },
];

/**
 * Look up a registered application by its ID.
 */
export function getAppById(id) {
  return appRegistry.find((app) => app.id === id) || null;
}

/**
 * Search registered applications by name, id, or description,
 * ranking exact/prefix/substring name & id matches ahead of description matches.
 */
export function searchApps(query) {
  const q = query.toLowerCase().trim();
  if (!q) return [...appRegistry];

  const scored = [];
  for (let i = 0; i < appRegistry.length; i += 1) {
    const app = appRegistry[i];
    const name = app.name.toLowerCase();
    const id = app.id.toLowerCase();
    const desc = app.description.toLowerCase();

    let rank = -1;
    if (name === q || id === q) {
      rank = 0;
    } else if (name.startsWith(q) || id.startsWith(q)) {
      rank = 1;
    } else if (name.includes(q) || id.includes(q)) {
      rank = 2;
    } else if (desc.includes(q)) {
      rank = 3;
    }

    if (rank !== -1) {
      scored.push({ app, rank, index: i });
    }
  }

  scored.sort((a, b) => (a.rank - b.rank) || (a.index - b.index));
  return scored.map((entry) => entry.app);
}
