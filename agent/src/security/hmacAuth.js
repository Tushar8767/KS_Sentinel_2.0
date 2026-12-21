/**
 * KS Sentinel 2.0 — Local Sentinel Agent HMAC Authentication
 * Phase 0 / SEC-AUTH-02
 *
 * Provides symmetric HMAC-SHA256 signing for outbound GatewayClient requests
 * and verification (with timestamp skew + replay nonce check) for inbound
 * CapabilityServer requests from the Gateway.
 */

const crypto = require('crypto');

const DEFAULT_MAX_SKEW_MS = 60 * 1000;
const AGENT_ID_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
const NONCE_REGEX = /^[A-Za-z0-9_-]{16,128}$/;
const HEX_SHA256_REGEX = /^[0-9a-f]{64}$/i;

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

class AgentHmacAuth {
  constructor(agentSecret = null, options = {}) {
    this.secret = typeof agentSecret === 'string' && agentSecret.trim().length > 0
      ? agentSecret.trim()
      : null;
    this.maxSkewMs = Math.max(1000, Number(options.maxSkewMs) || DEFAULT_MAX_SKEW_MS);
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.seenNonces = new Map();

    this.cleanupTimer = setInterval(() => this.pruneExpiredNonces(), 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  isConfigured() {
    return Boolean(this.secret);
  }

  pruneExpiredNonces() {
    const now = this.nowFn();
    for (const [key, expiresAt] of this.seenNonces.entries()) {
      if (now > expiresAt) {
        this.seenNonces.delete(key);
      }
    }
  }

  signAgentRequest({ agentId, method = 'POST', requestPath, rawBody = '' }) {
    if (!this.isConfigured()) {
      throw new Error('Cannot sign Agent request: AGENT_SECRET is not configured.');
    }
    const timestamp = String(this.nowFn());
    const nonce = crypto.randomBytes(16).toString('hex');
    const signature = signHmac({
      secret: this.secret,
      timestamp,
      nonce,
      method,
      requestPath,
      rawBody
    });

    return {
      'X-Agent-Id': String(agentId),
      'X-Agent-Timestamp': timestamp,
      'X-Agent-Nonce': nonce,
      'X-Agent-Signature': signature
    };
  }

  verifyGatewayRequest({ headers, method = 'POST', requestPath = '/api/capability/execute', rawBody, expectedAgentId }) {
    if (!this.isConfigured()) {
      return {
        ok: false,
        status: 503,
        code: 'AGENT_SECRET_NOT_CONFIGURED',
        message: 'Local agent capability authentication is not configured (AGENT_SECRET missing).'
      };
    }

    const agentId = headers['x-agent-id'];
    const timestamp = headers['x-gateway-timestamp'];
    const nonce = headers['x-gateway-nonce'];
    const signature = headers['x-gateway-signature'];

    if (!agentId || !timestamp || !nonce || !signature) {
      return {
        ok: false,
        status: 401,
        code: 'GATEWAY_AUTH_REQUIRED',
        message: 'Gateway authentication headers are required.'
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
        code: 'GATEWAY_AUTH_MALFORMED',
        message: 'Malformed gateway authentication headers.'
      };
    }

    if (expectedAgentId && agentId !== expectedAgentId) {
      return {
        ok: false,
        status: 403,
        code: 'AGENT_ID_MISMATCH',
        message: 'Target agentId does not match this local agent.'
      };
    }

    const now = this.nowFn();
    const tsNum = Number(timestamp);
    if (!Number.isFinite(tsNum) || Math.abs(now - tsNum) > this.maxSkewMs) {
      return {
        ok: false,
        status: 401,
        code: 'GATEWAY_TIMESTAMP_EXPIRED',
        message: 'Gateway request timestamp is outside the allowed window.'
      };
    }

    const expectedSig = signHmac({
      secret: this.secret,
      timestamp,
      nonce,
      method,
      requestPath,
      rawBody
    });

    const providedBuf = Buffer.from(signature, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (providedBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      return {
        ok: false,
        status: 401,
        code: 'GATEWAY_SIGNATURE_INVALID',
        message: 'Invalid gateway HMAC signature.'
      };
    }

    this.pruneExpiredNonces();
    const nonceKey = `gw:${agentId}:${nonce}`;
    if (this.seenNonces.has(nonceKey)) {
      return {
        ok: false,
        status: 401,
        code: 'GATEWAY_NONCE_REPLAY',
        message: 'Replayed gateway request nonce detected.'
      };
    }
    this.seenNonces.set(nonceKey, now + (this.maxSkewMs * 2));

    return { ok: true, agentId };
  }

  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.seenNonces.clear();
  }
}

module.exports = {
  AgentHmacAuth,
  buildCanonicalString,
  signHmac,
  computePayloadSha256
};
