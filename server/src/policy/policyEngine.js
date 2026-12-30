/**
 * KS Sentinel 2.0 — Central Policy Engine
 * Phase 4 / P4-1: Deterministic Authorization, Risk & Mode Evaluation
 *
 * Enforces:
 * - Explicit capability risk tiers (LOW, MEDIUM, HIGH, CRITICAL)
 * - Fail-closed default DENY for unknown/unlisted capabilities
 * - AI != Authority (AI sources can never receive ALLOW on mutations)
 * - Independent operation when Rakshak telemetry is UNKNOWN
 * - Privileged mutation gate locked (disabled) until P4-2 + P4-3 complete
 */

const { policyStore: defaultPolicyStore, VALID_POLICY_MODES } = require('./policyStore');

const RISK_TIERS = Object.freeze({
  LOW: 'LOW',
  MEDIUM: 'MEDIUM',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL'
});

const POLICY_DECISIONS = Object.freeze({
  ALLOW: 'ALLOW',
  REQUIRE_APPROVAL: 'REQUIRE_APPROVAL',
  DENY: 'DENY'
});

const RAKSHAK_POSTURES = Object.freeze(['UNKNOWN', 'HEALTHY', 'WARNING', 'ELEVATED', 'LOCKDOWN']);

/**
 * Authoritative capability risk & mutation catalog.
 * Read-only capabilities are active; Phase 4 mutating capabilities are cataloged
 * for policy evaluation while mutationDispatchEnabled remains false in P4-1.
 */
const CAPABILITY_RULES = Object.freeze({
  'machine.info.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only host platform, OS, CPU, memory, and storage telemetry'
  },
  'system.overview.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only host overview and live utilization snapshot'
  },
  'system.cpu.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only host CPU core breakdown and utilization telemetry'
  },
  'system.memory.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only host RAM capacity and utilization telemetry'
  },
  'system.storage.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only mounted drive and storage telemetry'
  },
  'system.network.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only host network adapter and IP address inventory'
  },
  'system.processes.list': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only paginated host running process summary'
  },
  'system.applications.list': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only paginated installed application inventory'
  },
  'system.services.list': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'telemetry',
    description: 'Read-only paginated operating system services status'
  },
  'project.health.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'workspace',
    description: 'Read-only project health diagnostics (Git, dependencies, build, tests, environment, security hygiene)'
  },
  'workspace.snapshot.list': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'workspace',
    description: 'Read-only listing of stored project recovery snapshots'
  },
  'workspace.snapshot.diff': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'workspace',
    description: 'Read-only checksum comparison between snapshot and working tree'
  },
  'workspace.snapshot.create': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'workspace',
    description: 'Capture bounded non-sensitive SHA-256 snapshot (requires Broker grant)'
  },
  'workspace.snapshot.keep': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'workspace',
    description: 'Mark snapshot verified and kept (requires Broker grant)'
  },
  'workspace.snapshot.delete': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'workspace',
    description: 'Delete stored recovery snapshot (requires Broker grant)'
  },
  'workspace.snapshot.rollback': {
    riskTier: RISK_TIERS.HIGH,
    mutation: true,
    category: 'security',
    description: 'Restore verified snapshot files back to project root (requires step-up approval)'
  },
  'workspace.file.list': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'filesystem',
    description: 'Read-only bounded directory listing within authorized root'
  },
  'workspace.file.stat': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'filesystem',
    description: 'Read-only file/directory metadata inspection within authorized root'
  },
  'workspace.file.read': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'filesystem',
    description: 'Read-only descriptor-bounded file preview within authorized root'
  },
  'workspace.git.status': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'git',
    description: 'Read-only structured Git repository working tree status'
  },
  'workspace.git.diff': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'git',
    description: 'Read-only bounded Git diff inspection'
  },
  'workspace.git.log': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'git',
    description: 'Read-only paginated Git commit history'
  },
  'workspace.git.branches': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'git',
    description: 'Read-only Git branch listing'
  },
  'workspace.git.remotes': {
    riskTier: RISK_TIERS.LOW,
    mutation: false,
    category: 'git',
    description: 'Read-only Git remote metadata with credentials scrubbed'
  },
  'workspace.git.stage': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'git',
    description: 'Stage workspace files for commit (requires Broker grant)'
  },
  'workspace.git.unstage': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'git',
    description: 'Unstage workspace files from Git index (requires Broker grant)'
  },
  'workspace.git.commit': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'git',
    description: 'Create Git commit in authorized repository (requires Broker grant)'
  },
  'workspace.git.branch.create': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'git',
    description: 'Create local Git branch (requires Broker grant)'
  },
  'workspace.git.checkout': {
    riskTier: RISK_TIERS.MEDIUM,
    mutation: true,
    category: 'git',
    description: 'Switch Git branch in authorized repository (requires Broker grant)'
  },
  'workspace.git.pull': {
    riskTier: RISK_TIERS.HIGH,
    mutation: true,
    category: 'git',
    description: 'Fast-forward pull from configured Git remote (requires step-up approval)'
  },
  'workspace.git.push': {
    riskTier: RISK_TIERS.HIGH,
    mutation: true,
    category: 'git',
    description: 'Non-force push to configured Git remote (requires step-up approval)'
  },
  'machine.lockdown': {
    riskTier: RISK_TIERS.HIGH,
    mutation: true,
    category: 'security',
    description: 'Lock down agent workspace mutations (requires step-up approval)'
  }
});

class PolicyEngine {
  constructor(options = {}) {
    this.policyStore = options.policyStore || defaultPolicyStore;
    this.auditLogger = options.auditLogger || null;
    // Privileged mutation dispatch stays locked until P4-2 (Broker) & P4-3 (Per-Agent Routing) enforce grants
    this.mutationDispatchEnabled = Boolean(options.mutationDispatchEnabled === true ? true : false);
    this.postureProvider = typeof options.postureProvider === 'function'
      ? options.postureProvider
      : () => 'UNKNOWN';
  }

  getMode() {
    return this.policyStore.getMode();
  }

  getPosture(agentId = null) {
    try {
      const raw = this.postureProvider(agentId);
      const normalized = typeof raw === 'string' ? raw.trim().toUpperCase() : 'UNKNOWN';
      return RAKSHAK_POSTURES.includes(normalized) ? normalized : 'UNKNOWN';
    } catch {
      return 'UNKNOWN';
    }
  }

  getRulesSummary() {
    return {
      mode: this.getMode(),
      validModes: [...VALID_POLICY_MODES],
      defaultPosture: this.getPosture(null),
      mutationGateOpen: this.mutationDispatchEnabled,
      invariants: {
        aiCannotAuthorize: true,
        unknownCapabilitiesDenied: true,
        stepUpRequiredForHighRisk: true,
        criticalActionsDeniedByDefault: true,
        operatesIndependentlyOfRakshak: true
      },
      capabilities: Object.entries(CAPABILITY_RULES).map(([id, rule]) => ({
        id,
        riskTier: rule.riskTier,
        mutation: rule.mutation,
        category: rule.category,
        description: rule.description
      }))
    };
  }

  /**
   * Deterministic policy evaluation for any capability request.
   */
  evaluate({
    actor = 'operator',
    source = 'human',
    capability,
    workspaceId = null,
    projectId = null,
    agentId = null,
    rakshakPosture = null
  } = {}) {
    const mode = this.getMode();
    const normalizedSource = source === 'ai' ? 'ai' : 'human';
    const posture = rakshakPosture
      ? (RAKSHAK_POSTURES.includes(String(rakshakPosture).trim().toUpperCase())
          ? String(rakshakPosture).trim().toUpperCase()
          : 'UNKNOWN')
      : this.getPosture(agentId);

    const rule = typeof capability === 'string' ? CAPABILITY_RULES[capability] : null;
    if (!rule) {
      return {
        decision: POLICY_DECISIONS.DENY,
        riskTier: RISK_TIERS.CRITICAL,
        requireStepUp: false,
        mutation: true,
        mutationGateOpen: this.mutationDispatchEnabled,
        ruleId: 'RULE_DEFAULT_DENY_UNKNOWN',
        reason: `Capability '${String(capability || '')}' is not registered in the Policy Engine catalog.`,
        mode,
        posture,
        source: normalizedSource,
        actor: String(actor || 'operator'),
        workspaceId: workspaceId || null,
        projectId: projectId || null,
        agentId: agentId || null
      };
    }

    const base = {
      riskTier: rule.riskTier,
      mutation: rule.mutation,
      mutationGateOpen: this.mutationDispatchEnabled,
      mode,
      posture,
      source: normalizedSource,
      actor: String(actor || 'operator'),
      workspaceId: workspaceId || null,
      projectId: projectId || null,
      agentId: agentId || null
    };

    // 1. CRITICAL tier is unconditionally denied by default
    if (rule.riskTier === RISK_TIERS.CRITICAL) {
      return {
        ...base,
        decision: POLICY_DECISIONS.DENY,
        requireStepUp: true,
        ruleId: 'RULE_CRITICAL_DENIED',
        reason: 'Critical-risk capabilities are denied by baseline policy.'
      };
    }

    // 2. Rakshak LOCKDOWN posture blocks all mutations, AI requests, and workspace access (allows host diagnostics only)
    if (posture === 'LOCKDOWN') {
      if ((capability === 'machine.info.read' || capability === 'system.overview.read') && normalizedSource === 'human') {
        return {
          ...base,
          decision: POLICY_DECISIONS.ALLOW,
          requireStepUp: false,
          ruleId: 'RULE_LOCKDOWN_DIAGNOSTICS_ONLY',
          reason: 'Rakshak LOCKDOWN permits read-only host diagnostic telemetry only.'
        };
      }
      return {
        ...base,
        decision: POLICY_DECISIONS.DENY,
        requireStepUp: true,
        ruleId: 'RULE_RAKSHAK_LOCKDOWN_DENY',
        reason: 'Target agent is under Rakshak LOCKDOWN posture; capability is blocked.'
      };
    }

    // 3. Emergency mode: read-only human inspection permitted; all mutations and AI requests denied
    if (mode === 'emergency') {
      if (normalizedSource === 'ai') {
        return {
          ...base,
          decision: POLICY_DECISIONS.DENY,
          requireStepUp: false,
          ruleId: 'RULE_EMERGENCY_AI_DISABLED',
          reason: 'AI actions and context queries are disabled while Gateway is in emergency mode.'
        };
      }
      if (rule.mutation || rule.riskTier !== RISK_TIERS.LOW) {
        return {
          ...base,
          decision: POLICY_DECISIONS.DENY,
          requireStepUp: true,
          ruleId: 'RULE_EMERGENCY_MUTATION_FROZEN',
          reason: 'Mutating and high-risk operations are frozen in emergency mode.'
        };
      }
      return {
        ...base,
        decision: POLICY_DECISIONS.ALLOW,
        requireStepUp: false,
        ruleId: 'RULE_EMERGENCY_READ_ONLY',
        reason: 'Read-only inspection is permitted under emergency mode.'
      };
    }

    // 4. AI != Authority: AI can never auto-execute non-LOW actions; proposals must wait for human Broker approval
    if (normalizedSource === 'ai') {
      if (posture === 'ELEVATED' || mode === 'strict') {
        return {
          ...base,
          decision: rule.riskTier === RISK_TIERS.LOW ? POLICY_DECISIONS.REQUIRE_APPROVAL : POLICY_DECISIONS.DENY,
          requireStepUp: rule.riskTier === RISK_TIERS.HIGH,
          ruleId: posture === 'ELEVATED' ? 'RULE_AI_ELEVATED_RESTRICTED' : 'RULE_AI_STRICT_APPROVAL',
          reason: rule.riskTier === RISK_TIERS.LOW
            ? 'Strict/Elevated policy requires human confirmation for AI read access.'
            : 'AI cannot authorize or directly execute mutating capabilities (AI != Authority).'
        };
      }

      if (rule.riskTier !== RISK_TIERS.LOW || rule.mutation) {
        return {
          ...base,
          decision: POLICY_DECISIONS.DENY,
          requireStepUp: rule.riskTier === RISK_TIERS.HIGH,
          ruleId: 'RULE_AI_NOT_AUTHORITY',
          reason: 'AI cannot directly execute mutating or high-risk capabilities; submit a Broker proposal for human approval.'
        };
      }

      return {
        ...base,
        decision: POLICY_DECISIONS.ALLOW,
        requireStepUp: false,
        ruleId: 'RULE_AI_READ_CONTEXT',
        reason: 'Read-only workspace context query allowed for AI under standard policy.'
      };
    }

    // 5. Human operator evaluation across standard vs strict modes & ELEVATED posture
    if (rule.riskTier === RISK_TIERS.LOW && !rule.mutation) {
      return {
        ...base,
        decision: POLICY_DECISIONS.ALLOW,
        requireStepUp: false,
        ruleId: posture === 'UNKNOWN' ? 'RULE_READ_ONLY_INDEPENDENT' : 'RULE_READ_ONLY_ALLOW',
        reason: posture === 'UNKNOWN'
          ? 'Read-only capability permitted (Policy Engine operating independently with Rakshak posture UNKNOWN).'
          : 'Read-only capability permitted.'
      };
    }

    if (rule.riskTier === RISK_TIERS.MEDIUM) {
      const requireStepUp = mode === 'strict' || posture === 'ELEVATED';
      return {
        ...base,
        decision: POLICY_DECISIONS.REQUIRE_APPROVAL,
        requireStepUp,
        ruleId: requireStepUp ? 'RULE_MEDIUM_APPROVAL_STEPUP' : 'RULE_MEDIUM_REQUIRE_APPROVAL',
        reason: requireStepUp
          ? 'Medium-risk mutation requires explicit human approval and password re-entry under strict/elevated policy.'
          : 'Medium-risk mutation requires explicit Execution Broker approval.'
      };
    }

    // HIGH tier: ALWAYS requires approval + mandatory operator password re-entry
    return {
      ...base,
      decision: POLICY_DECISIONS.REQUIRE_APPROVAL,
      requireStepUp: true,
      ruleId: 'RULE_HIGH_STEPUP_APPROVAL',
      reason: 'High-risk operation requires explicit Execution Broker approval and operator password re-entry.'
    };
  }

  /**
   * Runtime enforcement guard used by Gateway capability dispatchers.
   * Blocks any disallowed decision and keeps privileged mutations closed until P4-2/P4-3 unlock.
   */
  assertCapabilityAllowed(input) {
    const result = this.evaluate(input);

    if (result.mutation && !this.mutationDispatchEnabled) {
      const err = new Error('Privileged mutation dispatch is disabled until Execution Broker and Per-Agent Identity/Routing are active.');
      err.status = 403;
      err.code = 'MUTATION_GATE_CLOSED';
      err.policy = result;
      throw err;
    }

    if (result.decision !== POLICY_DECISIONS.ALLOW) {
      const err = new Error(result.reason || 'Operation denied by Policy Engine.');
      err.status = 403;
      err.code = result.decision === POLICY_DECISIONS.REQUIRE_APPROVAL ? 'APPROVAL_REQUIRED' : 'POLICY_DENIED';
      err.policy = result;
      throw err;
    }

    return result;
  }

  setMode(mode, { actor = 'operator', reason = '' } = {}) {
    const previousMode = this.getMode();
    const updated = this.policyStore.setMode(mode, { updatedBy: actor, reason });
    if (this.auditLogger && typeof this.auditLogger.record === 'function') {
      this.auditLogger.record({
        event: 'policy.mode.updated',
        actor,
        role: 'operator',
        outcome: 'success',
        target: mode,
        status: 200,
        detail: {
          previousMode,
          newMode: mode,
          ...(reason ? { reason } : {})
        }
      });
    }
    return updated;
  }
}

module.exports = {
  PolicyEngine,
  RISK_TIERS,
  POLICY_DECISIONS,
  RAKSHAK_POSTURES,
  CAPABILITY_RULES
};
