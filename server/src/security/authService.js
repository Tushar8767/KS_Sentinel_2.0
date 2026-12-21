/**
 * KS Sentinel 2.0 — Operator Authentication Service
 * Phase 0 / SEC-AUTH-01: Operator Authentication & Authorization
 *
 * Uses Node.js built-in crypto:
 * - crypto.scryptSync + random 16-byte salt for password hashing
 * - crypto.timingSafeEqual for constant-time credential comparison
 * - crypto.randomBytes(32) for opaque 256-bit session tokens
 * - SHA-256 token digests in memory so raw session tokens are never stored
 */

const crypto = require('crypto');

const SESSION_COOKIE_NAME = 'ks_sentinel_session';
const SCRYPT_PARAMS = Object.freeze({ N: 16384, r: 8, p: 1 });
const SCRYPT_KEY_LENGTH = 64;
const TOKEN_REGEX = /^[A-Za-z0-9_-]{43,}$/;
const DUMMY_HASH = 'scrypt$00000000000000000000000000000000$' + '00'.repeat(SCRYPT_KEY_LENGTH);

/**
 * Hash a plaintext password with a fresh 16-byte random salt using scrypt.
 */
function hashPassword(password) {
  if (typeof password !== 'string' || password.length === 0) {
    throw new Error('Password must be a non-empty string.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEY_LENGTH, SCRYPT_PARAMS).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Verify a candidate password against a stored `scrypt$<salt>$<hash>` string in constant time.
 */
function verifyPassword(candidate, storedHash) {
  if (typeof candidate !== 'string' || typeof storedHash !== 'string') {
    return false;
  }

  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }

  const [, salt, expectedHex] = parts;
  if (!/^[0-9a-f]+$/i.test(salt) || !/^[0-9a-f]+$/i.test(expectedHex) || expectedHex.length % 2 !== 0) {
    return false;
  }

  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const derivedBuf = crypto.scryptSync(candidate, salt, expectedBuf.length, SCRYPT_PARAMS);

  if (derivedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(derivedBuf, expectedBuf);
}

/**
 * Constant-time string comparison via fixed-length SHA-256 digests.
 */
function constantTimeStringEqual(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a || '')).digest();
  const hashB = crypto.createHash('sha256').update(String(b || '')).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashToken(rawToken) {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function parseCookies(cookieHeader) {
  const cookies = Object.create(null);
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return cookies;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const rawVal = pair.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

class AuthService {
  constructor(config = {}) {
    const envUsername = config.username ?? process.env.AUTH_USERNAME ?? 'operator';
    this.username = String(envUsername).trim() || 'operator';
    this.nodeEnv = config.nodeEnv ?? process.env.NODE_ENV ?? 'development';

    const configuredHash = config.passwordHash ?? process.env.AUTH_PASSWORD_HASH;
    const configuredPlain = config.password ?? process.env.AUTH_PASSWORD;

    if (typeof configuredHash === 'string' && configuredHash.trim().startsWith('scrypt$')) {
      this.passwordHash = configuredHash.trim();
    } else if (typeof configuredPlain === 'string' && configuredPlain.length > 0) {
      this.passwordHash = hashPassword(configuredPlain);
    } else {
      this.passwordHash = null;
    }

    this.sessionTtlMs = Math.max(
      1000,
      Number(config.sessionTtlMs ?? process.env.AUTH_SESSION_TTL_MS) || 8 * 60 * 60 * 1000
    );
    this.idleTimeoutMs = Math.max(
      1000,
      Number(config.idleTimeoutMs ?? process.env.AUTH_IDLE_TIMEOUT_MS) || 30 * 60 * 1000
    );
    this.nowFn = typeof config.nowFn === 'function' ? config.nowFn : () => Date.now();

    // Map<tokenHash, { tokenHash, username, role, createdAt, lastSeenAt, expiresAt }>
    this.sessions = new Map();

    // Periodically purge expired sessions so memory stays bounded
    this.cleanupTimer = setInterval(() => this.pruneExpiredSessions(), 5 * 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  isConfigured() {
    return Boolean(this.passwordHash);
  }

  authenticate(username, password) {
    if (!this.isConfigured()) {
      const err = new Error('Gateway authentication is not configured. Set AUTH_PASSWORD_HASH or AUTH_PASSWORD.');
      err.status = 503;
      err.code = 'AUTH_NOT_CONFIGURED';
      throw err;
    }

    const candidateUser = typeof username === 'string' ? username.trim() : '';
    const candidatePass = typeof password === 'string' ? password : '';

    const userMatches = constantTimeStringEqual(candidateUser, this.username);
    const passMatches = verifyPassword(candidatePass, this.passwordHash || DUMMY_HASH);

    return userMatches && passMatches;
  }

  createSession(username = this.username) {
    const token = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashToken(token);
    const now = this.nowFn();
    const expiresAt = now + this.sessionTtlMs;

    this.sessions.set(tokenHash, {
      tokenHash,
      username,
      role: 'operator',
      createdAt: now,
      lastSeenAt: now,
      expiresAt
    });

    return {
      token,
      username,
      role: 'operator',
      expiresAt: new Date(expiresAt).toISOString(),
      maxAgeSeconds: Math.floor(this.sessionTtlMs / 1000)
    };
  }

  verifySession(rawToken) {
    if (typeof rawToken !== 'string' || !TOKEN_REGEX.test(rawToken)) {
      return null;
    }

    const tokenHash = hashToken(rawToken);
    const record = this.sessions.get(tokenHash);
    if (!record) {
      return null;
    }

    const now = this.nowFn();
    if (now > record.expiresAt || (now - record.lastSeenAt) > this.idleTimeoutMs) {
      this.sessions.delete(tokenHash);
      return null;
    }

    record.lastSeenAt = now;
    return {
      sessionId: tokenHash.slice(0, 12),
      username: record.username,
      role: record.role,
      expiresAt: new Date(record.expiresAt).toISOString()
    };
  }

  revokeSession(rawToken) {
    if (typeof rawToken !== 'string' || rawToken.length === 0) {
      return false;
    }
    return this.sessions.delete(hashToken(rawToken));
  }

  pruneExpiredSessions() {
    const now = this.nowFn();
    for (const [tokenHash, record] of this.sessions.entries()) {
      if (now > record.expiresAt || (now - record.lastSeenAt) > this.idleTimeoutMs) {
        this.sessions.delete(tokenHash);
      }
    }
  }

  extractTokenFromRequest(req) {
    const cookies = parseCookies(req?.headers?.cookie);
    return cookies[SESSION_COOKIE_NAME] || null;
  }

  shouldUseSecureCookie(req) {
    if (process.env.COOKIE_SECURE === 'true') return true;
    if (process.env.COOKIE_SECURE === 'false') return false;
    if (req?.secure || req?.protocol === 'https') return true;
    return (
      this.nodeEnv === 'production' &&
      req?.hostname !== 'localhost' &&
      req?.hostname !== '127.0.0.1' &&
      req?.hostname !== '::1'
    );
  }

  buildSessionCookie(token, maxAgeSeconds, req) {
    const secureAttr = this.shouldUseSecureCookie(req) ? '; Secure' : '';
    return `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secureAttr}`;
  }

  buildClearCookie(req) {
    const secureAttr = this.shouldUseSecureCookie(req) ? '; Secure' : '';
    return `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secureAttr}`;
  }

  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.sessions.clear();
  }
}

module.exports = {
  SESSION_COOKIE_NAME,
  AuthService,
  hashPassword,
  verifyPassword,
  parseCookies
};
