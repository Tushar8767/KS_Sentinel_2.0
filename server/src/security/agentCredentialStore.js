/**
 * KS Sentinel 2.0 — Per-Agent Credential, Enrollment & Revocation Store
 * Phase 4 / P4-3: Multi-Agent Identity Lifecycle
 *
 * Manages:
 * - Static per-agent credentials from AGENT_CREDENTIALS env/config
 * - Dynamic enrollment & revocation metadata persisted in server/data/agents.json
 * - AES-256-GCM at-rest sealing of enrolled agent secrets (no plaintext secrets on disk)
 * - Immediate revocation enforcement across both static and enrolled agents
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { loadJsonStore, saveJsonAtomic } = require('../persistence/jsonFileStore');

const DEFAULT_AGENTS_STORAGE_PATH = path.resolve(__dirname, '../../data/agents.json');
const AGENT_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

function parseAgentCredentialsMap(rawValue) {
  const map = new Map();
  if (!rawValue) return map;

  if (typeof rawValue === 'object' && !Array.isArray(rawValue)) {
    for (const [id, secret] of Object.entries(rawValue)) {
      const cleanId = String(id || '').trim();
      const cleanSecret = typeof secret === 'string' ? secret.trim() : '';
      if (AGENT_ID_RE.test(cleanId) && cleanSecret.length > 0) {
        map.set(cleanId, cleanSecret);
      }
    }
    return map;
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return map;

    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        return parseAgentCredentialsMap(parsed);
      } catch {
        return map;
      }
    }

    for (const pair of trimmed.split(/[;,]+/)) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const cleanId = pair.slice(0, idx).trim();
      const cleanSecret = pair.slice(idx + 1).trim();
      if (AGENT_ID_RE.test(cleanId) && cleanSecret.length > 0) {
        map.set(cleanId, cleanSecret);
      }
    }
  }

  return map;
}

function fingerprintSecret(secret) {
  return crypto.createHash('sha256').update(String(secret)).digest('hex').slice(0, 12);
}

class AgentCredentialStore {
  constructor(options = {}) {
    this.storagePath = options.storagePath || DEFAULT_AGENTS_STORAGE_PATH;
    this.nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
    this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.lastCorruptBackup = null;

    const rawStatic = options.agentCredentials !== undefined
      ? options.agentCredentials
      : process.env.AGENT_CREDENTIALS;
    this.staticCredentials = parseAgentCredentialsMap(rawStatic);

    const rawMaster = options.masterKey !== undefined
      ? options.masterKey
      : (process.env.AGENT_MASTER_KEY || (this.nodeEnv !== 'production' ? (options.devFallbackKey || process.env.AGENT_SECRET) : null));
    const trimmedMaster = typeof rawMaster === 'string' && rawMaster.trim().length > 0 ? rawMaster.trim() : null;
    this.sealingKey = trimmedMaster
      ? crypto.scryptSync(trimmedMaster, 'ks-sentinel-agent-seal-v1', 32)
      : null;

    // Map<agentId, { agentId, agentName, status, keyFingerprint, encryptedSecret, createdAt, createdBy, revokedAt, revokedBy, reason }>
    this.records = new Map();
    this.init();
  }

  init() {
    const { data, backedUpTo } = loadJsonStore(this.storagePath, 'AGENT CREDENTIAL STORE');
    this.lastCorruptBackup = backedUpTo;

    if (data && Array.isArray(data.agents)) {
      for (const rec of data.agents) {
        if (rec && typeof rec.agentId === 'string' && AGENT_ID_RE.test(rec.agentId)) {
          this.records.set(rec.agentId, rec);
        }
      }
    }
  }

  snapshot() {
    return structuredClone(Array.from(this.records.entries()));
  }

  restore(snap) {
    this.records = new Map(snap);
  }

  withRollback(fn) {
    const snap = this.snapshot();
    try {
      return fn();
    } catch (err) {
      this.restore(snap);
      throw err;
    }
  }

  saveToDisk() {
    const payload = {
      version: '1.0.0',
      updatedAt: new Date(this.nowFn()).toISOString(),
      agents: Array.from(this.records.values())
    };
    saveJsonAtomic(this.storagePath, payload);
  }

  _sealSecret(plaintext) {
    if (!this.sealingKey) {
      const err = new Error('AGENT_MASTER_KEY is required to seal dynamically enrolled agent credentials.');
      err.status = 503;
      err.code = 'ENROLLMENT_MASTER_KEY_REQUIRED';
      throw err;
    }
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.sealingKey, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      alg: 'aes-256-gcm',
      iv: iv.toString('base64url'),
      tag: tag.toString('base64url'),
      ct: ciphertext.toString('base64url')
    };
  }

  _unsealSecret(sealed) {
    if (!sealed || !this.sealingKey || sealed.alg !== 'aes-256-gcm') {
      return null;
    }
    try {
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        this.sealingKey,
        Buffer.from(sealed.iv, 'base64url')
      );
      decipher.setAuthTag(Buffer.from(sealed.tag, 'base64url'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(sealed.ct, 'base64url')),
        decipher.final()
      ]);
      return plain.toString('utf8');
    } catch {
      return null;
    }
  }

  hasPerAgentCredentials() {
    if (this.staticCredentials.size > 0) return true;
    for (const rec of this.records.values()) {
      if (rec.status === 'ACTIVE' && rec.encryptedSecret) {
        return true;
      }
    }
    return false;
  }

  isRevoked(agentId) {
    const rec = this.records.get(String(agentId || '').trim());
    return Boolean(rec && rec.status === 'REVOKED');
  }

  hasConfiguredAgent(agentId) {
    const cleanId = String(agentId || '').trim();
    if (!cleanId) return false;
    if (this.isRevoked(cleanId)) return false;
    const rec = this.records.get(cleanId);
    if (rec && rec.status === 'ACTIVE' && rec.encryptedSecret) return true;
    return this.staticCredentials.has(cleanId);
  }

  getSecretForAgent(agentId) {
    const cleanId = String(agentId || '').trim();
    if (!cleanId || this.isRevoked(cleanId)) {
      return null;
    }
    const rec = this.records.get(cleanId);
    if (rec && rec.status === 'ACTIVE' && rec.encryptedSecret) {
      return this._unsealSecret(rec.encryptedSecret);
    }
    if (this.staticCredentials.has(cleanId)) {
      return this.staticCredentials.get(cleanId);
    }
    return null;
  }

  enrollAgent({ agentId, agentName = '', issuedBy = 'operator' } = {}) {
    const cleanId = String(agentId || '').trim();
    if (!AGENT_ID_RE.test(cleanId)) {
      const err = new Error('Invalid agentId format.');
      err.status = 400;
      err.code = 'INVALID_AGENT_ID';
      throw err;
    }

    const existing = this.records.get(cleanId);
    if (existing && existing.status === 'ACTIVE') {
      const err = new Error(`Agent '${cleanId}' is already enrolled and active.`);
      err.status = 409;
      err.code = 'AGENT_ALREADY_ENROLLED';
      throw err;
    }

    const rawSecret = crypto.randomBytes(32).toString('base64url');
    const encryptedSecret = this._sealSecret(rawSecret);
    const nowIso = new Date(this.nowFn()).toISOString();

    const record = {
      agentId: cleanId,
      agentName: String(agentName || cleanId).trim().slice(0, 120),
      status: 'ACTIVE',
      keyFingerprint: fingerprintSecret(rawSecret),
      encryptedSecret,
      createdAt: nowIso,
      createdBy: String(issuedBy || 'operator'),
      revokedAt: null,
      revokedBy: null,
      reason: null
    };

    this.withRollback(() => {
      this.records.set(cleanId, record);
      this.saveToDisk();
    });

    return {
      agent: this._sanitizeRecord(record),
      agentSecret: rawSecret
    };
  }

  revokeAgent(agentId, { revokedBy = 'operator', reason = '' } = {}) {
    const cleanId = String(agentId || '').trim();
    if (!AGENT_ID_RE.test(cleanId)) {
      const err = new Error('Invalid agentId format.');
      err.status = 400;
      err.code = 'INVALID_AGENT_ID';
      throw err;
    }

    const existing = this.records.get(cleanId);
    const isKnownStatic = this.staticCredentials.has(cleanId);
    if (!existing && !isKnownStatic) {
      const err = new Error(`Agent '${cleanId}' is not enrolled or registered.`);
      err.status = 404;
      err.code = 'AGENT_NOT_FOUND';
      throw err;
    }

    const nowIso = new Date(this.nowFn()).toISOString();
    const record = {
      agentId: cleanId,
      agentName: existing?.agentName || cleanId,
      status: 'REVOKED',
      keyFingerprint: existing?.keyFingerprint || (isKnownStatic ? fingerprintSecret(this.staticCredentials.get(cleanId)) : null),
      encryptedSecret: null,
      createdAt: existing?.createdAt || nowIso,
      createdBy: existing?.createdBy || 'env',
      revokedAt: nowIso,
      revokedBy: String(revokedBy || 'operator'),
      reason: String(reason || '').trim() || 'Revoked by operator'
    };

    this.withRollback(() => {
      this.records.set(cleanId, record);
      this.saveToDisk();
    });

    return this._sanitizeRecord(record);
  }

  listAgentRecords() {
    const out = new Map();
    for (const [id, secret] of this.staticCredentials.entries()) {
      out.set(id, {
        agentId: id,
        agentName: id,
        status: 'ACTIVE',
        source: 'env',
        keyFingerprint: fingerprintSecret(secret),
        createdAt: null,
        revokedAt: null,
        reason: null
      });
    }
    for (const [id, rec] of this.records.entries()) {
      out.set(id, {
        ...this._sanitizeRecord(rec),
        source: rec.createdBy === 'env' ? 'env' : 'enrolled'
      });
    }
    return Array.from(out.values());
  }

  getAgentRecord(agentId) {
    const cleanId = String(agentId || '').trim();
    const rec = this.records.get(cleanId);
    if (rec) {
      return {
        ...this._sanitizeRecord(rec),
        source: rec.createdBy === 'env' ? 'env' : 'enrolled'
      };
    }
    if (this.staticCredentials.has(cleanId)) {
      return {
        agentId: cleanId,
        agentName: cleanId,
        status: 'ACTIVE',
        source: 'env',
        keyFingerprint: fingerprintSecret(this.staticCredentials.get(cleanId)),
        createdAt: null,
        revokedAt: null,
        reason: null
      };
    }
    return null;
  }

  _sanitizeRecord(rec) {
    return {
      agentId: rec.agentId,
      agentName: rec.agentName,
      status: rec.status,
      keyFingerprint: rec.keyFingerprint || null,
      createdAt: rec.createdAt || null,
      createdBy: rec.createdBy || null,
      revokedAt: rec.revokedAt || null,
      revokedBy: rec.revokedBy || null,
      reason: rec.reason || null
    };
  }
}

module.exports = {
  AgentCredentialStore,
  parseAgentCredentialsMap,
  DEFAULT_AGENTS_STORAGE_PATH
};
