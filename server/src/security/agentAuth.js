/**
 * KS Sentinel 2.0 — Gateway Agent Authentication Service
 * Phase 0 / SEC-AUTH-02: Gateway <-> Agent Authentication & Identity Protection
 *
 * Implements bidirectional HMAC-SHA256 authentication with:
 * - Timestamp skew validation (+/- 60s default)
 * - Replay nonce protection
 * - Constant-time signature verification (crypto.timingSafeEqual)
 * - Optional ALLOWED_AGENT_IDS allowlist
 * - Fail-closed behavior when AGENT_SECRET is unconfigured
 */

const crypto = require('crypto');
const { parseAgentCredentialsMap } = require('./agentCredentialStore');

const DEFAULT_MAX_SKEW_MS = 60 * 1000;
const DEFAULT_GRANT_TTL_MS = 15 * 1000;
const MAX_GRANT_TTL_MS = 30 * 1000;
const AGENT_ID_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
const NONCE_REGEX = /^[A-Za-z0-9_-]{16,128}$/;
const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;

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

function computePayloadSha256(rawBody) {
  if (Buffer.isBuffer(rawBody)) {
    return crypto.createHash('sha256').update(rawBody).digest('hex');
  }
  return crypto.createHash('sha256').update(typeof rawBody === 'string' ? rawBody : '').digest('hex');
}

function buildCanonicalString({ timestamp, nonce, method, requestPath, rawBody }) {
  const upperMethod = String(method || 'POST').toUpperCase();
  const payloadHash = computePayloadSha256(rawBody);
  return `${timestamp}.${nonce}.${upperMethod}.${requestPath}.${payloadHash}`;
}

function signHmac({ secret, timestamp, nonce, method, requestPath, rawBody }) {
  const canonical = buildCanonicalString({ timestamp, nonce, method, requestPath, rawBody });
  return crypto.createHmac('sha256', secret).update(canonical).digest('hex');
}

function parseAllowedAgentIds(rawValue) {
  if (rawValue === undefined || rawValue === null) return null;
  const list = Array.isArray(rawValue)
    ? rawValue
    : String(rawValue).split(',');
  const cleaned = list.map((id) => String(id).trim()).filter(Boolean);
  return cleaned.length > 0 ? new Set(cleaned) : null;
}

class AgentAuthService {
  constructor(config = {}) {
    const rawSecret = config.agentSecret !== undefined ? config.agentSecret : process.env.AGENT_SECRET;
    this.secret = typeof rawSecret === 'string' && rawSecret.trim().length > 0
      ? rawSecret.trim()
      : null;

    const rawPerAgent = config.agentCredentials !== undefined ? config.agentCredentials : process.env.AGENT_CREDENTIALS;
    this.perAgentSecrets = parseAgentCredentialsMap(rawPerAgent);
    this.credentialStore = config.agentCredentialStore || null;
    this.multiAgentOverride = config.multiAgent === true;

    const rawAllowed = config.allowedAgentIds !== undefined
      ? config.allowedAgentIds
      : process.env.ALLOWED_AGENT_IDS;
    this.allowedAgentIds = parseAllowedAgentIds(rawAllowed);

    this.maxSkewMs = Math.max(
      1000,
      Number(config.maxSkewMs ?? process.env.AGENT_AUTH_MAX_SKEW_MS) || DEFAULT_MAX_SKEW_MS
    );
    this.nowFn = typeof config.nowFn === 'function' ? config.nowFn : () => Date.now();
    this.seenNonces = new Map();

    this.cleanupTimer = setInterval(() => this.pruneExpiredNonces(), 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  setCredentialStore(credentialStore) {
    this.credentialStore = credentialStore;
  }

  isAgentRevoked(agentId) {
    return Boolean(this.credentialStore && this.credentialStore.isRevoked(agentId));
  }

  getSecretForAgent(agentId) {
    const cleanId = String(agentId || '').trim();
    if (!cleanId) return null;
    if (this.isAgentRevoked(cleanId)) return null;

    if (this.credentialStore) {
      const storeSecret = this.credentialStore.getSecretForAgent(cleanId);
      if (storeSecret) return storeSecret;
    }

    if (this.perAgentSecrets.has(cleanId)) {
      return this.perAgentSecrets.get(cleanId);
    }

    // Never fall back to global AGENT_SECRET if per-agent credentials exist in config/store for multi-agent separation
    if (this.perAgentSecrets.size > 0 || (this.credentialStore && this.credentialStore.hasPerAgentCredentials())) {
      return null;
    }

    return this.secret;
  }

  isMultiAgentEnabled() {
    if (this.multiAgentOverride) return true;
    if (this.perAgentSecrets.size > 0) return true;
    if (this.credentialStore && this.credentialStore.hasPerAgentCredentials()) return true;
    return false;
  }

  isConfigured() {
    return Boolean(
      this.secret ||
      this.perAgentSecrets.size > 0 ||
      (this.credentialStore && this.credentialStore.hasPerAgentCredentials())
    );
  }

  pruneExpiredNonces() {
    const now = this.nowFn();
    for (const [key, expiresAt] of this.seenNonces.entries()) {
      if (now > expiresAt) {
        this.seenNonces.delete(key);
      }
    }
  }

  verifyAgentRequest(req) {
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: 503,
        code: 'AGENT_AUTH_NOT_CONFIGURED',
        message: 'Gateway agent authentication is not configured (AGENT_SECRET missing).'
      };
    }

    const agentId = req.headers['x-agent-id'];
    const timestamp = req.headers['x-agent-timestamp'];
    const nonce = req.headers['x-agent-nonce'];
    const signature = req.headers['x-agent-signature'];

    if (!agentId || !timestamp || !nonce || !signature) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_AUTH_REQUIRED',
        message: 'Agent authentication headers are required.'
      };
    }

    if (
      typeof agentId !== 'string' || !AGENT_ID_REGEX.test(agentId) ||
      typeof timestamp !== 'string' || !/^\d{10,16}$/.test(timestamp) ||
      typeof nonce !== 'string' || !NONCE_REGEX.test(nonce) ||
      typeof signature !== 'string' || !HEX_SHA256_REGEX.test(signature)
    ) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_AUTH_MALFORMED',
        message: 'Malformed agent authentication headers.'
      };
    }

    if (this.allowedAgentIds && !this.allowedAgentIds.has(agentId)) {
      return {
        ok: false,
        status: 403,
        code: 'AGENT_NOT_ALLOWED',
        message: 'Agent ID is not in the Gateway allowlist.'
      };
    }

    if (this.isAgentRevoked(agentId)) {
      return {
        ok: false,
        status: 403,
        code: 'AGENT_REVOKED',
        message: 'Agent credentials have been revoked.'
      };
    }

    const agentSecret = this.getSecretForAgent(agentId);
    if (!agentSecret) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_CREDENTIALS_UNKNOWN',
        message: 'No active credentials configured for this Agent ID.'
      };
    }

    const now = this.nowFn();
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > this.maxSkewMs) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_TIMESTAMP_EXPIRED',
        message: 'Agent request timestamp is outside the allowed window.'
      };
    }

    if (req.body && req.body.agentId !== undefined && String(req.body.agentId) !== agentId) {
      return {
        ok: false,
        status: 403,
        code: 'AGENT_ID_MISMATCH',
        message: 'Payload agentId does not match authenticated X-Agent-Id.'
      };
    }

    const requestPath = (req.originalUrl || req.url || '').split('?')[0];
    const rawBody = req.rawBody !== undefined ? req.rawBody : JSON.stringify(req.body || {});
    const expectedSig = signHmac({
      secret: agentSecret,
      timestamp,
      nonce,
      method: req.method,
      requestPath,
      rawBody
    });

    const providedBuf = Buffer.from(signature, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_SIGNATURE_INVALID',
        message: 'Invalid agent HMAC signature.'
      };
    }

    this.pruneExpiredNonces();
    const nonceKey = `agent:${agentId}:${nonce}`;
    if (this.seenNonces.has(nonceKey)) {
      return {
        ok: false,
        status: 401,
        code: 'AGENT_NONCE_REPLAY',
        message: 'Replayed agent request nonce detected.'
      };
    }
    this.seenNonces.set(nonceKey, now + (this.maxSkewMs * 2));

    return { ok: true, agentId };
  }

  signGatewayRequest({ agentId, method = 'POST', requestPath = '/api/capability/execute', rawBody = '' }) {
    const secret = this.getSecretForAgent(agentId);
    if (!secret) {
      throw new Error(`Cannot sign Gateway request: no active credential configured for agent '${agentId}'.`);
    }
    const timestamp = String(this.nowFn());
    const nonce = crypto.randomBytes(16).toString('hex');
    const signature = signHmac({
      secret,
      timestamp,
      nonce,
      method,
      requestPath,
      rawBody
    });

    return {
      'X-Agent-Id': String(agentId),
      'X-Gateway-Timestamp': timestamp,
      'X-Gateway-Nonce': nonce,
      'X-Gateway-Signature': signature
    };
  }

  signExecutionGrant({ agentId, capability, params = {}, actor = 'operator', ttlMs = DEFAULT_GRANT_TTL_MS }) {
    const targetAgentId = String(agentId || '').trim();
    const secret = this.getSecretForAgent(targetAgentId);
    if (!secret) {
      throw new Error(`Cannot sign execution grant: no active credential configured for agent '${targetAgentId}'.`);
    }
    if (!targetAgentId || !capability || typeof capability !== 'string') {
      throw new Error('Cannot sign execution grant: valid agentId and capability are required.');
    }

    const safeTtl = Math.max(1000, Math.min(MAX_GRANT_TTL_MS, Number(ttlMs) || DEFAULT_GRANT_TTL_MS));
    const grantId = crypto.randomUUID();
    const exp = this.nowFn() + safeTtl;
    const safeActor = String(actor || 'operator');
    const paramsHash = computeParamsHash(params);
    const canonical = buildGrantCanonicalString({
      grantId,
      agentId: targetAgentId,
      capability,
      paramsHash,
      actor: safeActor,
      exp
    });
    const sig = crypto.createHmac('sha256', secret).update(canonical).digest('hex');

    return {
      grantId,
      agentId: targetAgentId,
      capability,
      paramsHash,
      actor: safeActor,
      exp,
      sig
    };
  }

  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.seenNonces.clear();
  }
}

function createAgentAuthMiddleware(agentAuthService) {
  return function requireAgentAuth(req, res, next) {
    const result = agentAuthService.verifyAgentRequest(req);
    if (!result.ok) {
      return res.status(result.status).json({
        error: 'Agent Authentication Failed',
        code: result.code,
        message: result.message
      });
    }
    req.agentAuth = { agentId: result.agentId, role: 'agent' };
    next();
  };
}

module.exports = {
  AgentAuthService,
  createAgentAuthMiddleware,
  buildCanonicalString,
  signHmac,
  computePayloadSha256,
  stableStringify,
  computeParamsHash,
  buildGrantCanonicalString
};
