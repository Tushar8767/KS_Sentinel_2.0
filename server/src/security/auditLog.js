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
const MAX_READ_TAIL_BYTES = 2 * 1024 * 1024;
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
    const safeLimit = Math.min(2000, Math.max(1, Number.isFinite(Number(limit)) ? Math.floor(Number(limit)) : 100));

    let rawText = '';
    const stat = fs.statSync(this.logPath);
    if (stat.size <= MAX_READ_TAIL_BYTES) {
      rawText = fs.readFileSync(this.logPath, 'utf8');
    } else {
      const startPos = Math.max(0, stat.size - MAX_READ_TAIL_BYTES);
      const readLen = stat.size - startPos;
      const buf = Buffer.allocUnsafe(readLen);
      const fd = fs.openSync(this.logPath, 'r');
      try {
        const bytesRead = fs.readSync(fd, buf, 0, readLen, startPos);
        rawText = buf.subarray(0, bytesRead).toString('utf8');
      } finally {
        fs.closeSync(fd);
      }
      const firstNewline = rawText.indexOf('\n');
      if (firstNewline !== -1) {
        rawText = rawText.slice(firstNewline + 1);
      }
    }

    const lines = rawText
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0);
    const slice = lines.slice(-safeLimit);
    const parsed = [];
    for (const line of slice) {
      try {
        const entry = JSON.parse(line);
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          parsed.push(entry);
        }
      } catch {
        // Skip malformed or partially flushed JSONL line safely
      }
    }
    return parsed;
  }
}

const auditLogger = new AuditLogger();

module.exports = {
  AuditLogger,
  auditLogger,
  DEFAULT_AUDIT_LOG_PATH
};
