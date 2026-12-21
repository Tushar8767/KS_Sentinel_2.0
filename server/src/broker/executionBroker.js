/**
 * KS Sentinel 2.0 — Controlled Execution Broker
 * Phase 4 / P4-2: Policy-Evaluated Approvals & Signed One-Time Grants
 *
 * Mediates privileged capability requests:
 *   Validate -> Policy Evaluate -> Queue PENDING_APPROVAL -> Human/Step-Up Approve
 *   -> Re-evaluate Policy -> Mint Signed One-Time Grant -> Dispatch -> Audit
 *
 * Security invariants:
 * - AI-sourced requests can never self-approve or bypass human review.
 * - Pending approvals live strictly in memory (fail-closed across restarts).
 * - Privileged mutations stay blocked while PolicyEngine.mutationDispatchEnabled is false.
 */

const crypto = require('crypto');
const { computeParamsHash } = require('../security/agentAuth');
const { POLICY_DECISIONS } = require('../policy/policyEngine');

const DEFAULT_REQUEST_TTL_MS = 5 * 60 * 1000;
const DEFAULT_GRANT_TTL_MS = 15 * 1000;
const DEFAULT_MAX_REQUESTS = 200;

function sanitizeBrokerEntry(entry) {
  return {
    id: entry.id,
    capability: entry.capability,
    paramsHash: entry.paramsHash,
    targetAgentId: entry.targetAgentId,
    workspaceId: entry.workspaceId,
    projectId: entry.projectId,
    actor: entry.actor,
    source: entry.source,
    reason: entry.reason,
    riskTier: entry.riskTier,
    requireStepUp: entry.requireStepUp,
    ruleId: entry.ruleId,
    status: entry.status,
    createdAt: entry.createdAt,
    expiresAt: entry.expiresAt,
    decidedBy: entry.decidedBy,
    decidedAt: entry.decidedAt,
    grantId: entry.grantId,
    error: entry.error,
    rejectionReason: entry.rejectionReason || null
  };
}

class ExecutionBroker {
  constructor({
    policyEngine,
    agentRegistry,
    agentAuthService,
    workspaceStore = null,
    auditLogger = null,
    requestTtlMs = DEFAULT_REQUEST_TTL_MS,
    grantTtlMs = DEFAULT_GRANT_TTL_MS,
    maxRequests = DEFAULT_MAX_REQUESTS,
    nowFn = () => Date.now()
  }) {
    if (!policyEngine || !agentRegistry || !agentAuthService) {
      throw new Error('ExecutionBroker requires policyEngine, agentRegistry, and agentAuthService.');
    }

    this.policyEngine = policyEngine;
    this.agentRegistry = agentRegistry;
    this.agentAuthService = agentAuthService;
    this.workspaceStore = workspaceStore;
    this.auditLogger = auditLogger;
    this.requestTtlMs = Math.max(1000, Number(requestTtlMs) || DEFAULT_REQUEST_TTL_MS);
    this.grantTtlMs = Math.max(1000, Math.min(30000, Number(grantTtlMs) || DEFAULT_GRANT_TTL_MS));
    this.maxRequests = Math.max(10, Number(maxRequests) || DEFAULT_MAX_REQUESTS);
    this.nowFn = typeof nowFn === 'function' ? nowFn : () => Date.now();
    this.requests = new Map();
  }

  _recordAudit(entry) {
    if (this.auditLogger && typeof this.auditLogger.record === 'function') {
      this.auditLogger.record(entry);
    }
  }

  _expireStale() {
    const now = this.nowFn();
    for (const entry of this.requests.values()) {
      if (entry.status === 'PENDING_APPROVAL' && now > entry.expiresAtMs) {
        entry.status = 'EXPIRED';
        this._recordAudit({
          event: 'broker.request.expired',
          actor: entry.actor,
          role: 'system',
          outcome: 'expired',
          target: entry.capability,
          status: 410,
          detail: { requestId: entry.id, agentId: entry.targetAgentId }
        });
      }
    }

    if (this.requests.size > this.maxRequests) {
      for (const [id, entry] of this.requests.entries()) {
        if (entry.status !== 'PENDING_APPROVAL') {
          this.requests.delete(id);
          if (this.requests.size <= this.maxRequests) break;
        }
      }
    }
  }

  _resolveTargetAgentId(workspaceId, explicitAgentId) {
    let wsAgentId = null;
    if (workspaceId && this.workspaceStore) {
      const ws = this.workspaceStore.getWorkspace(workspaceId);
      if (!ws) {
        const err = new Error(`Workspace not found: ${workspaceId}`);
        err.status = 404;
        err.code = 'WORKSPACE_NOT_FOUND';
        throw err;
      }
      wsAgentId = ws.agentId || null;
    }

    if (wsAgentId && explicitAgentId && wsAgentId !== explicitAgentId) {
      const err = new Error(`Agent '${explicitAgentId}' does not match workspace bound agent '${wsAgentId}'.`);
      err.status = 400;
      err.code = 'AGENT_WORKSPACE_MISMATCH';
      throw err;
    }

    const activeAgentId = this.agentRegistry.getStatus()?.agent?.agentId || null;
    return wsAgentId || explicitAgentId || activeAgentId || 'sentinel-local-agent-01';
  }

  listRequests({ status = null, agentId = null } = {}) {
    this._expireStale();
    const list = [];
    for (const entry of this.requests.values()) {
      if (status && entry.status !== status) continue;
      if (agentId && entry.targetAgentId !== agentId) continue;
      list.push(sanitizeBrokerEntry(entry));
    }
    return list.reverse();
  }

  getRequest(id) {
    this._expireStale();
    const entry = this.requests.get(id);
    return entry ? sanitizeBrokerEntry(entry) : null;
  }

  createRequest({
    actor = 'operator',
    source = 'human',
    capability,
    params = {},
    workspaceId = null,
    projectId = null,
    agentId = null,
    reason = ''
  } = {}) {
    this._expireStale();

    const targetAgentId = this._resolveTargetAgentId(workspaceId, agentId);
    const policy = this.policyEngine.evaluate({
      actor,
      source,
      capability,
      workspaceId,
      projectId,
      agentId: targetAgentId
    });

    if (policy.decision === POLICY_DECISIONS.DENY) {
      this._recordAudit({
        event: 'broker.request.denied',
        actor,
        role: policy.source === 'ai' ? 'ai' : 'operator',
        outcome: 'denied',
        target: capability,
        status: 403,
        detail: { ruleId: policy.ruleId, riskTier: policy.riskTier, agentId: targetAgentId }
      });
      const err = new Error(policy.reason || 'Capability denied by Policy Engine.');
      err.status = 403;
      err.code = 'POLICY_DENIED';
      err.policy = policy;
      throw err;
    }

    if (policy.decision === POLICY_DECISIONS.ALLOW) {
      return {
        requiresApproval: false,
        status: 'ALLOWED',
        policy,
        request: null
      };
    }

    const pendingCount = Array.from(this.requests.values()).filter((r) => r.status === 'PENDING_APPROVAL').length;
    if (pendingCount >= this.maxRequests) {
      const err = new Error('Execution Broker approval queue is full. Resolve pending requests first.');
      err.status = 429;
      err.code = 'BROKER_QUEUE_FULL';
      throw err;
    }

    const now = this.nowFn();
    const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
    const entry = {
      id: crypto.randomUUID(),
      capability,
      params: safeParams,
      paramsHash: computeParamsHash(safeParams),
      targetAgentId,
      workspaceId: workspaceId || null,
      projectId: projectId || null,
      actor: String(actor || 'operator'),
      source: policy.source,
      reason: String(reason || ''),
      riskTier: policy.riskTier,
      requireStepUp: Boolean(policy.requireStepUp),
      ruleId: policy.ruleId,
      status: 'PENDING_APPROVAL',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.requestTtlMs).toISOString(),
      expiresAtMs: now + this.requestTtlMs,
      decidedBy: null,
      decidedAt: null,
      grantId: null,
      error: null,
      result: null,
      rejectionReason: null
    };

    this.requests.set(entry.id, entry);
    this._recordAudit({
      event: 'broker.request.created',
      actor: entry.actor,
      role: entry.source === 'ai' ? 'ai' : 'operator',
      outcome: 'pending',
      target: entry.capability,
      status: 202,
      detail: {
        requestId: entry.id,
        riskTier: entry.riskTier,
        requireStepUp: entry.requireStepUp,
        agentId: entry.targetAgentId
      }
    });

    return {
      requiresApproval: true,
      status: entry.status,
      policy,
      request: sanitizeBrokerEntry(entry)
    };
  }

  /**
   * Queue an AI-suggested capability proposal strictly as PENDING_APPROVAL.
   * AI proposals NEVER auto-execute and require human approval (+ step-up on HIGH/strict).
   */
  createAiProposal({
    actor = 'operator',
    capability,
    params = {},
    workspaceId = null,
    projectId = null,
    agentId = null,
    reason = ''
  } = {}) {
    this._expireStale();

    const targetAgentId = this._resolveTargetAgentId(workspaceId, agentId);
    // Validate against baseline human approver eligibility (denies CRITICAL, LOCKDOWN, emergency, unknown)
    const humanPolicy = this.policyEngine.evaluate({
      actor,
      source: 'human',
      capability,
      workspaceId,
      projectId,
      agentId: targetAgentId
    });

    if (humanPolicy.decision === POLICY_DECISIONS.DENY) {
      this._recordAudit({
        event: 'broker.ai_proposal.denied',
        actor: String(actor || 'operator'),
        role: 'ai',
        outcome: 'denied',
        target: capability,
        status: 403,
        detail: { ruleId: humanPolicy.ruleId, riskTier: humanPolicy.riskTier, agentId: targetAgentId }
      });
      const err = new Error(humanPolicy.reason || 'AI proposal capability is denied by Policy Engine.');
      err.status = 403;
      err.code = 'POLICY_DENIED';
      throw err;
    }

    const pendingCount = Array.from(this.requests.values()).filter((r) => r.status === 'PENDING_APPROVAL').length;
    if (pendingCount >= this.maxRequests) {
      const err = new Error('Execution Broker approval queue is full.');
      err.status = 429;
      err.code = 'BROKER_QUEUE_FULL';
      throw err;
    }

    const now = this.nowFn();
    const safeParams = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
    const entry = {
      id: crypto.randomUUID(),
      capability,
      params: safeParams,
      paramsHash: computeParamsHash(safeParams),
      targetAgentId,
      workspaceId: workspaceId || null,
      projectId: projectId || null,
      actor: String(actor || 'operator'),
      source: 'ai',
      reason: String(reason || 'AI Center proposed action (awaiting human approval)').slice(0, 256),
      riskTier: humanPolicy.riskTier,
      requireStepUp: Boolean(humanPolicy.requireStepUp || humanPolicy.riskTier === 'HIGH'),
      ruleId: humanPolicy.ruleId,
      status: 'PENDING_APPROVAL',
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + this.requestTtlMs).toISOString(),
      expiresAtMs: now + this.requestTtlMs,
      decidedBy: null,
      decidedAt: null,
      grantId: null,
      error: null,
      result: null,
      rejectionReason: null
    };

    this.requests.set(entry.id, entry);
    this._recordAudit({
      event: 'broker.ai_proposal.created',
      actor: entry.actor,
      role: 'ai',
      outcome: 'pending',
      target: entry.capability,
      status: 202,
      detail: {
        requestId: entry.id,
        riskTier: entry.riskTier,
        requireStepUp: entry.requireStepUp,
        agentId: entry.targetAgentId
      }
    });

    return {
      requiresApproval: true,
      requiresHumanDecision: true,
      status: entry.status,
      policy: humanPolicy,
      request: sanitizeBrokerEntry(entry)
    };
  }

  _requirePendingEntry(id) {
    this._expireStale();
    const entry = this.requests.get(id);
    if (!entry) {
      const err = new Error(`Execution Broker request not found: ${id}`);
      err.status = 404;
      err.code = 'BROKER_REQUEST_NOT_FOUND';
      throw err;
    }
    if (entry.status === 'EXPIRED') {
      const err = new Error('Execution Broker request has expired.');
      err.status = 410;
      err.code = 'BROKER_REQUEST_EXPIRED';
      throw err;
    }
    if (entry.status !== 'PENDING_APPROVAL') {
      const err = new Error(`Execution Broker request already resolved with status '${entry.status}'.`);
      err.status = 409;
      err.code = 'BROKER_ALREADY_DECIDED';
      throw err;
    }
    return entry;
  }

  getApprovalRequirements(id) {
    const entry = this._requirePendingEntry(id);
    const livePolicy = this.policyEngine.evaluate({
      actor: entry.actor,
      source: entry.source,
      capability: entry.capability,
      workspaceId: entry.workspaceId,
      projectId: entry.projectId,
      agentId: entry.targetAgentId
    });
    return {
      request: sanitizeBrokerEntry(entry),
      policy: livePolicy,
      requireStepUp: Boolean(livePolicy.requireStepUp || entry.requireStepUp)
    };
  }

  async approveRequest(id, { actor = 'operator', stepUpVerified = false } = {}) {
    const entry = this._requirePendingEntry(id);

    // Re-evaluate Policy Engine at approval time to catch emergency/lockdown escalations
    const livePolicy = this.policyEngine.evaluate({
      actor: String(actor || 'operator'),
      source: 'human',
      capability: entry.capability,
      workspaceId: entry.workspaceId,
      projectId: entry.projectId,
      agentId: entry.targetAgentId
    });

    if (livePolicy.decision === POLICY_DECISIONS.DENY) {
      entry.status = 'REJECTED';
      entry.decidedBy = String(actor || 'operator');
      entry.decidedAt = new Date(this.nowFn()).toISOString();
      entry.rejectionReason = livePolicy.reason;
      this._recordAudit({
        event: 'broker.approve.denied_by_policy',
        actor: entry.decidedBy,
        role: 'operator',
        outcome: 'denied',
        target: entry.capability,
        status: 403,
        detail: { requestId: entry.id, ruleId: livePolicy.ruleId }
      });
      const err = new Error(livePolicy.reason || 'Approval denied due to current Policy Engine rules.');
      err.status = 403;
      err.code = 'POLICY_DENIED';
      throw err;
    }

    const needsStepUp = Boolean(livePolicy.requireStepUp || entry.requireStepUp);
    if (needsStepUp && !stepUpVerified) {
      const err = new Error('Operator password re-entry is required for this approval.');
      err.status = 401;
      err.code = 'STEP_UP_REQUIRED';
      throw err;
    }

    if (livePolicy.mutation && !this.policyEngine.mutationDispatchEnabled) {
      this._recordAudit({
        event: 'broker.approve.blocked',
        actor: String(actor || 'operator'),
        role: 'operator',
        outcome: 'denied',
        target: entry.capability,
        status: 403,
        detail: { requestId: entry.id, code: 'MUTATION_GATE_CLOSED' }
      });
      const err = new Error('Privileged mutation dispatch is disabled until Per-Agent Identity and Routing (P4-3) are active.');
      err.status = 403;
      err.code = 'MUTATION_GATE_CLOSED';
      throw err;
    }

    const grant = this.agentAuthService.signExecutionGrant({
      agentId: entry.targetAgentId,
      capability: entry.capability,
      params: entry.params,
      actor: String(actor || 'operator'),
      ttlMs: this.grantTtlMs
    });

    const nowIso = new Date(this.nowFn()).toISOString();
    entry.status = 'APPROVED';
    entry.decidedBy = String(actor || 'operator');
    entry.decidedAt = nowIso;
    entry.grantId = grant.grantId;

    this._recordAudit({
      event: 'broker.request.approved',
      actor: entry.decidedBy,
      role: 'operator',
      outcome: 'success',
      target: entry.capability,
      status: 200,
      detail: {
        requestId: entry.id,
        grantId: grant.grantId,
        agentId: entry.targetAgentId,
        stepUpVerified: Boolean(stepUpVerified)
      }
    });

    try {
      const timeoutMs = (entry.capability === 'workspace.git.pull' || entry.capability === 'workspace.git.push')
        ? 30000
        : undefined;
      const result = await this.agentRegistry.executeCapability(entry.capability, entry.params, {
        grant,
        targetAgentId: entry.targetAgentId,
        ...(timeoutMs ? { timeoutMs } : {})
      });
      entry.status = 'EXECUTED';
      entry.result = result;
      this._recordAudit({
        event: 'broker.execute.success',
        actor: entry.decidedBy,
        role: 'gateway',
        outcome: 'success',
        target: entry.capability,
        status: 200,
        detail: { requestId: entry.id, grantId: grant.grantId, agentId: entry.targetAgentId }
      });
      return {
        request: sanitizeBrokerEntry(entry),
        result
      };
    } catch (err) {
      entry.status = 'FAILED';
      entry.error = err && err.message ? err.message : 'Capability execution failed';
      this._recordAudit({
        event: 'broker.execute.failed',
        actor: entry.decidedBy,
        role: 'gateway',
        outcome: 'error',
        target: entry.capability,
        status: err?.status || 502,
        detail: { requestId: entry.id, grantId: grant.grantId, code: err?.code || 'EXECUTION_FAILED' }
      });
      throw err;
    }
  }

  rejectRequest(id, { actor = 'operator', reason = '' } = {}) {
    const entry = this._requirePendingEntry(id);
    entry.status = 'REJECTED';
    entry.decidedBy = String(actor || 'operator');
    entry.decidedAt = new Date(this.nowFn()).toISOString();
    entry.rejectionReason = String(reason || '').trim() || 'Rejected by operator';

    this._recordAudit({
      event: 'broker.request.rejected',
      actor: entry.decidedBy,
      role: 'operator',
      outcome: 'success',
      target: entry.capability,
      status: 200,
      detail: { requestId: entry.id, agentId: entry.targetAgentId }
    });

    return sanitizeBrokerEntry(entry);
  }
}

module.exports = {
  ExecutionBroker,
  DEFAULT_REQUEST_TTL_MS,
  DEFAULT_GRANT_TTL_MS
};
