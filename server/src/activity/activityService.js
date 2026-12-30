/**
 * KS Sentinel 2.0 — Unified Activity Timeline Service
 * Module 15: Activity Center
 *
 * Normalizes persisted Gateway AuditLogger entries into the 7 unified
 * KS Sentinel activity domains:
 *   system | git | workspace | ai | security | machine | agent
 *
 * SECURITY GUARANTEES:
 * - Reads strictly through AuditLogger (inherits secret redaction).
 * - Never reads arbitrary log files, env vars, or host filesystem paths.
 * - Enforces bounded scan size, search length, and paginated slices.
 */

const { auditLogger: defaultAuditLogger } = require('../security/auditLog');

const ACTIVITY_CATEGORIES = Object.freeze([
  'system',
  'git',
  'workspace',
  'ai',
  'security',
  'machine',
  'agent'
]);

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_SCAN_ENTRIES = 1000;

const EVENT_TITLES = Object.freeze({
  'auth.login.success': 'Operator Login',
  'auth.login.failure': 'Failed Login Attempt',
  'auth.logout': 'Operator Logout',
  'auth.stepup.success': 'Step-Up Verified',
  'auth.stepup.failure': 'Step-Up Verification Failed',
  'agent.register': 'Agent Registered',
  'agent.register.rejected': 'Agent Registration Rejected',
  'agent.disconnect': 'Agent Disconnected',
  'agent.ws.connected': 'Agent Tunnel Connected',
  'agent.ws.disconnected': 'Agent Tunnel Disconnected',
  'agent.ws.rejected': 'Agent Tunnel Rejected',
  'agent.enrolled': 'Machine Enrolled',
  'agent.enroll.error': 'Machine Enrollment Failed',
  'agent.revoked': 'Machine Credential Revoked',
  'workspace.create': 'Workspace Created',
  'workspace.open': 'Workspace Opened',
  'workspace.activate': 'Workspace Activated',
  'workspace.close': 'Workspace Closed',
  'workspace.update': 'Workspace Updated',
  'workspace.delete': 'Workspace Deleted',
  'project.create': 'Project Created',
  'project.open': 'Project Opened',
  'project.activate': 'Project Activated',
  'project.close': 'Project Closed',
  'project.update': 'Project Updated',
  'project.delete': 'Project Deleted',
  'policy.evaluate': 'Policy Evaluated',
  'policy.mode.updated': 'Policy Mode Updated',
  'policy.mode.error': 'Policy Mode Update Failed',
  'broker.request.created': 'Broker Action Requested',
  'broker.request.denied': 'Broker Action Denied',
  'broker.request.approved': 'Broker Action Approved',
  'broker.request.rejected': 'Broker Action Rejected',
  'broker.request.expired': 'Broker Grant Expired',
  'broker.ai_proposal.created': 'AI Action Proposed',
  'broker.ai_proposal.denied': 'AI Proposal Denied',
  'broker.approve.denied_by_policy': 'Approval Denied by Policy',
  'broker.approve.blocked': 'Approval Blocked',
  'broker.execute.success': 'Broker Action Executed',
  'broker.execute.failed': 'Broker Execution Failed',
  'ai.chat.completed': 'AI Analysis Completed'
});

function formatFallbackTitle(eventName) {
  return String(eventName || 'activity')
    .split('.')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function classifyCategory(event, target) {
  if (event.startsWith('ai.') || event.startsWith('broker.ai_proposal')) {
    return 'ai';
  }
  if ((event === 'broker.execute.success' || event === 'broker.execute.failed') && target.startsWith('workspace.git.')) {
    return 'git';
  }
  if (event === 'capability.execute') {
    if (target.startsWith('workspace.git.')) return 'git';
    if (target.startsWith('workspace.file.') || target.startsWith('workspace.snapshot.') || target.startsWith('project.')) return 'workspace';
    if (target.startsWith('system.') || target === 'machine.info.read') return 'system';
    if (target.startsWith('machine.')) return 'machine';
    return 'system';
  }
  if (event.startsWith('workspace.') || event.startsWith('project.')) {
    return 'workspace';
  }
  if (
    event === 'agent.enrolled' ||
    event === 'agent.revoked' ||
    event === 'agent.enroll.error' ||
    event.startsWith('machine.')
  ) {
    return 'machine';
  }
  if (event.startsWith('agent.')) {
    return 'agent';
  }
  if (event.startsWith('auth.') || event.startsWith('policy.') || event.startsWith('broker.')) {
    return 'security';
  }
  return 'system';
}

function classifySeverity(event, outcome, status) {
  if (outcome === 'error' || (status !== null && status >= 500) || event.endsWith('.failed')) {
    return 'danger';
  }
  if (
    outcome === 'denied' ||
    (status !== null && status >= 400) ||
    event.includes('rejected') ||
    event === 'agent.revoked' ||
    event === 'auth.login.failure' ||
    event === 'auth.stepup.failure'
  ) {
    return 'warn';
  }
  if (
    outcome === 'success' &&
    (
      event.endsWith('.created') ||
      event.endsWith('.create') ||
      event.endsWith('.approved') ||
      event.endsWith('.success') ||
      event.endsWith('.completed') ||
      event.endsWith('.connected') ||
      event.endsWith('.enrolled') ||
      event === 'agent.register'
    )
  ) {
    return 'success';
  }
  return 'info';
}

function classifyAuditEntry(entry, index = 0) {
  const event = String(entry?.event || 'system.event');
  const target = entry?.target ? String(entry.target) : '';
  const outcome = String(entry?.outcome || 'success').toLowerCase();
  const status = Number.isInteger(entry?.status) ? entry.status : null;
  const category = classifyCategory(event, target);
  const severity = classifySeverity(event, outcome, status);

  let title = EVENT_TITLES[event] || formatFallbackTitle(event);
  if (event === 'capability.execute' && target) {
    title = `Executed ${target}`;
  } else if ((event === 'broker.execute.success' || event === 'broker.execute.failed') && target) {
    title = `${EVENT_TITLES[event]} (${target})`;
  }

  const timestamp = entry?.timestamp ? String(entry.timestamp) : new Date(0).toISOString();

  return {
    id: `${timestamp}|${event}|${target}|${index}`,
    timestamp,
    category,
    severity,
    title,
    event,
    actor: entry?.actor ? String(entry.actor) : null,
    role: entry?.role ? String(entry.role) : 'system',
    outcome,
    target: target || null,
    status,
    detail: entry?.detail && typeof entry.detail === 'object' ? entry.detail : null
  };
}

function buildEmptyCategoryCounts(total = 0) {
  const counts = { all: total };
  for (const cat of ACTIVITY_CATEGORIES) {
    counts[cat] = 0;
  }
  return counts;
}

class ActivityService {
  constructor({ auditLogger = defaultAuditLogger, maxScanEntries = MAX_SCAN_ENTRIES } = {}) {
    this.auditLogger = auditLogger;
    this.maxScanEntries = Math.min(2000, Math.max(50, Number(maxScanEntries) || MAX_SCAN_ENTRIES));
  }

  getEntries() {
    if (!this.auditLogger || typeof this.auditLogger.readRecent !== 'function') {
      return [];
    }
    const raw = this.auditLogger.readRecent(this.maxScanEntries);
    if (!Array.isArray(raw)) return [];

    // Reverse so most recent entries come first
    const normalized = raw.map((entry, idx) => classifyAuditEntry(entry, idx));
    normalized.reverse();
    return normalized;
  }

  queryActivity({
    category = 'all',
    outcome = 'all',
    search = '',
    offset = 0,
    limit = DEFAULT_LIMIT
  } = {}) {
    const cleanCategory = ACTIVITY_CATEGORIES.includes(category) ? category : 'all';
    const cleanOutcome = ['success', 'denied', 'error'].includes(outcome) ? outcome : 'all';
    const cleanSearch = typeof search === 'string' ? search.trim().toLowerCase() : '';
    const safeOffset = Math.max(0, Number.isInteger(Number(offset)) ? Number(offset) : 0);
    const safeLimit = Math.min(MAX_LIMIT, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : DEFAULT_LIMIT));

    const allEntries = this.getEntries();
    const counts = buildEmptyCategoryCounts(allEntries.length);
    for (const item of allEntries) {
      if (counts[item.category] !== undefined) {
        counts[item.category] += 1;
      }
    }

    let filtered = allEntries;
    if (cleanCategory !== 'all') {
      filtered = filtered.filter((item) => item.category === cleanCategory);
    }
    if (cleanOutcome !== 'all') {
      filtered = filtered.filter((item) => item.outcome === cleanOutcome);
    }
    if (cleanSearch) {
      filtered = filtered.filter((item) => {
        const hay = [
          item.title,
          item.event,
          item.actor,
          item.target,
          item.category,
          item.outcome,
          item.detail ? JSON.stringify(item.detail) : ''
        ].filter(Boolean).join(' ').toLowerCase();
        return hay.includes(cleanSearch);
      });
    }

    const filteredTotal = filtered.length;
    const paged = filtered.slice(safeOffset, safeOffset + safeLimit);
    const truncated = safeOffset + paged.length < filteredTotal;

    return {
      items: paged,
      total: allEntries.length,
      filteredTotal,
      offset: safeOffset,
      limit: safeLimit,
      truncated,
      counts,
      categories: ACTIVITY_CATEGORIES,
      timestamp: new Date().toISOString()
    };
  }

  getSummary({ limit = 5 } = {}) {
    const safeLimit = Math.min(25, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 5));
    const result = this.queryActivity({ offset: 0, limit: safeLimit });
    return {
      total: result.total,
      counts: result.counts,
      recent: result.items,
      categories: ACTIVITY_CATEGORIES,
      timestamp: result.timestamp
    };
  }
}

module.exports = {
  ActivityService,
  ACTIVITY_CATEGORIES,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  classifyAuditEntry
};
