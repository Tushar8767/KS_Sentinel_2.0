/**
 * KS Sentinel 2.0 — Append-Only Security Audit Logger
 * Phase 2 / P2-2: Accountability Trail
 *
 * Writes single-line JSONL records to an append-only audit log for auth,
 * workspace/project lifecycle, agent connection/WebSocket, and capability events.
 * Strictly excludes credentials, session tokens, secrets, and file contents.
 */

const fs = require('fs');
const path = require('path');

const DEFAULT_AUDIT_LOG_PATH = path.resolve(__dirname, '../../data/audit.log');
const REDACTED_KEYS = new Set([
  'password', 'stepUpPassword', 'passwordHash', 'token', 'secret', 'agentSecret',
  'encryptedSecret', 'masterKey', 'aiApiKey', 'apiKey', 'rawBody', 'cookie', 'authorization', 'content', 'signature', 'sig', 'grantSignature'
]);

function sanitizeDetail(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) {
    return undefined;
  }
  const clean = {};
  for (const [k, v] of Object.entries(detail)) {
    if (REDACTED_KEYS.has(k) || REDACTED_KEYS.has(k.toLowerCase())) continue;
    if (v === undefined) continue;
    if (typeof v === 'string') {
      clean[k] = v.length > 256 ? `${v.slice(0, 256)}...` : v;
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      clean[k] = v;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

class AuditLogger {
  constructor(options = {}) {
    this.logPath = options.logPath || process.env.AUDIT_LOG_PATH || DEFAULT_AUDIT_LOG_PATH;
    this.enabled = options.enabled !== false;
  }

  record({ event, actor = null, role = 'system', outcome = 'success', target = null, status = null, detail = null } = {}) {
    if (!this.enabled || !event) return null;

    const entry = {
      timestamp: new Date().toISOString(),
      event: String(event),
      actor: actor ? String(actor) : null,
      role: String(role || 'system'),
      outcome: String(outcome || 'success'),
      target: target ? String(target) : null,
      status: Number.isInteger(status) ? status : null
    };

    const safeDetail = sanitizeDetail(detail);
    if (safeDetail) {
      entry.detail = safeDetail;
    }

    try {
      const dir = path.dirname(this.logPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.appendFileSync(this.logPath, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', flag: 'a' });
    } catch (err) {
      console.error('[AUDIT LOG ERROR]:', err && err.message ? err.message : 'Write failed');
    }

    return entry;
  }

  readRecent(limit = 100) {
    if (!this.logPath || !fs.existsSync(this.logPath)) return [];
    const lines = fs.readFileSync(this.logPath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    const slice = lines.slice(-Math.max(1, Number(limit) || 100));
    return slice.map((line) => JSON.parse(line));
  }
}

const auditLogger = new AuditLogger();

module.exports = {
  AuditLogger,
  auditLogger,
  DEFAULT_AUDIT_LOG_PATH
};
