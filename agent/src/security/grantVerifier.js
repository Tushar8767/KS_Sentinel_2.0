/**
 * KS Sentinel 2.0 — Local Sentinel Agent Execution Grant Verifier
 * Phase 4 / P4-2: Independent Verification of Signed One-Time Grants
 *
 * Enforces on the host Agent before any non-read-only capability runs:
 * - Fail-closed when AGENT_SECRET is unconfigured
 * - Constant-time HMAC-SHA256 signature verification
 * - Target agentId & capability equality
 * - Strict expiration + maximum TTL cap (<= 30s + clock skew)
 * - Canonical SHA-256 params binding (prevents parameter tampering)
 * - Single-use grantId replay protection
 */

const crypto = require('crypto');

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_SHA256_RE = /^[0-9a-f]{64}$/i;
const DEFAULT_MAX_GRANT_TTL_MS = 30 * 1000;
const DEFAULT_CLOCK_SKEW_MS = 5 * 1000;

const READ_ONLY_CAPABILITIES = new Set([
  'machine.info.read',
  'system.overview.read',
  'system.cpu.read',
  'system.memory.read',
  'system.storage.read',
  'system.network.read',
  'system.processes.list',
  'system.applications.list',
  'system.services.list',
  'project.health.read',
  'workspace.snapshot.list',
  'workspace.snapshot.diff',
  'workspace.file.list',
  'workspace.file.stat',
  'workspace.file.read',
  'workspace.git.status',
  'workspace.git.diff',
  'workspace.git.log',
  'workspace.git.branches',
  'workspace.git.remotes'
]);

function stableStringify(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : stableStringify(item))).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function computeParamsHash(params = {}) {
  const normalized = params && typeof params === 'object' ? params : {};
  return crypto.createHash('sha256').update(stableStringify(normalized)).digest('hex');
}

function buildGrantCanonicalString({ grantId, agentId, capability, paramsHash, actor, exp }) {
  return `grant.${grantId}.${agentId}.${capability}.${paramsHash}.${actor}.${exp}`;
}

function isReadOnlyCapability(capability) {
  return READ_ONLY_CAPABILITIES.has(capability);
}

class GrantVerifier {
  constructor(agentSecret = null, options = {}) {
    this.secret = typeof agentSecret === 'string' && agentSecret.trim().length > 0
      ? agentSecret.trim()
      : null;
    this.expectedAgentId = options.expectedAgentId ? String(options.expectedAgentId) : null;
    this.maxGrantTtlMs = Math.max(1000, Number(options.maxGrantTtlMs) || DEFAULT_MAX_GRANT_TTL_MS);
    this.clockSkewMs = Math.max(0, Number(options.clockSkewMs) ?? DEFAULT_CLOCK_SKEW_MS);
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.usedGrants = new Map();

    this.cleanupTimer = setInterval(() => this.pruneExpiredGrants(), 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  isConfigured() {
    return Boolean(this.secret);
  }

  pruneExpiredGrants() {
    const now = this.nowFn();
    for (const [grantId, retainUntil] of this.usedGrants.entries()) {
      if (now > retainUntil) {
        this.usedGrants.delete(grantId);
      }
    }
  }

  verifyGrant({ capability, params = {}, grant }) {
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: 503,
        code: 'GRANT_AUTH_NOT_CONFIGURED',
        message: 'Agent execution grant verification is unavailable (AGENT_SECRET missing).'
      };
    }

    if (!grant || typeof grant !== 'object' || Array.isArray(grant)) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_REQUIRED',
        message: 'A signed single-use execution grant is required for this capability.'
      };
    }

    const { grantId, agentId, capability: grantCapability, paramsHash, actor, exp, sig } = grant;
    if (
      typeof grantId !== 'string' || !UUID_V4_RE.test(grantId) ||
      typeof agentId !== 'string' || !agentId ||
      typeof grantCapability !== 'string' || !grantCapability ||
      typeof paramsHash !== 'string' || !HEX_SHA256_RE.test(paramsHash) ||
      typeof actor !== 'string' || !actor ||
      typeof exp !== 'number' || !Number.isFinite(exp) ||
      typeof sig !== 'string' || !HEX_SHA256_RE.test(sig)
    ) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_MALFORMED',
        message: 'Execution grant payload is malformed.'
      };
    }

    if (this.expectedAgentId && agentId !== this.expectedAgentId) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_AGENT_MISMATCH',
        message: 'Execution grant agentId does not match this local agent.'
      };
    }

    if (grantCapability !== capability) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_CAPABILITY_MISMATCH',
        message: 'Execution grant capability does not match requested capability.'
      };
    }

    const now = this.nowFn();
    if (now > exp + this.clockSkewMs) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_EXPIRED',
        message: 'Execution grant has expired.'
      };
    }

    if ((exp - now) > (this.maxGrantTtlMs + this.clockSkewMs)) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_TTL_EXCEEDED',
        message: 'Execution grant lifetime exceeds maximum permitted duration.'
      };
    }

    const expectedParamsHash = computeParamsHash(params);
    if (paramsHash.toLowerCase() !== expectedParamsHash.toLowerCase()) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_PARAMS_MISMATCH',
        message: 'Capability parameters do not match signed execution grant.'
      };
    }

    const canonical = buildGrantCanonicalString({
      grantId,
      agentId,
      capability: grantCapability,
      paramsHash,
      actor,
      exp
    });
    const expectedSig = crypto.createHmac('sha256', this.secret).update(canonical).digest('hex');

    const providedBuf = Buffer.from(sig, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_SIGNATURE_INVALID',
        message: 'Invalid execution grant signature.'
      };
    }

    this.pruneExpiredGrants();
    if (this.usedGrants.has(grantId)) {
      return {
        ok: false,
        status: 403,
        code: 'GRANT_REPLAYED',
        message: 'Execution grant has already been consumed.'
      };
    }

    this.usedGrants.set(grantId, exp + 60 * 1000);
    return { ok: true, grantId, actor };
  }

  assertGrantForCapability(capability, params = {}, grant = null) {
    if (isReadOnlyCapability(capability)) {
      return { ok: true, readOnly: true };
    }

    const result = this.verifyGrant({ capability, params, grant });
    if (!result.ok) {
      const err = new Error(result.message);
      err.status = result.status;
      err.code = result.code;
      throw err;
    }
    return result;
  }

  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.usedGrants.clear();
  }
}

module.exports = {
  GrantVerifier,
  READ_ONLY_CAPABILITIES,
  isReadOnlyCapability,
  stableStringify,
  computeParamsHash,
  buildGrantCanonicalString
};
