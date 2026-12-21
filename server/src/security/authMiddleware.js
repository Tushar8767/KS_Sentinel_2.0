/**
 * KS Sentinel 2.0 — Operator Authentication & CSRF Middleware
 * Phase 0 / SEC-AUTH-01
 */

const SAFE_HTTP_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function getAllowedOriginsForRequest(req) {
  const allowed = new Set();

  const rawCors = process.env.CORS_ORIGIN;
  if (rawCors && rawCors !== 'true' && rawCors !== '*') {
    for (const item of rawCors.split(',')) {
      const trimmed = item.trim();
      if (trimmed) {
        try {
          allowed.add(new URL(trimmed).origin);
        } catch {
          // Ignore malformed entries
        }
      }
    }
  }

  const host = req.get('host');
  if (host) {
    const proto = req.protocol || 'http';
    allowed.add(`${proto}://${host}`);
  }

  if ((process.env.NODE_ENV || 'development') !== 'production') {
    allowed.add('http://localhost:5173');
    allowed.add('http://127.0.0.1:5173');
  }

  return allowed;
}

function createAuthMiddleware(authService) {
  /**
   * Require a valid, non-expired operator session cookie.
   */
  function requireOperatorAuth(req, res, next) {
    const token = authService.extractTokenFromRequest(req);
    if (!token) {
      return res.status(401).json({
        error: 'Authentication Required',
        code: 'AUTH_REQUIRED',
        message: 'A valid operator session is required to access this resource.'
      });
    }

    const session = authService.verifySession(token);
    if (!session) {
      return res.status(401).json({
        error: 'Session Invalid or Expired',
        code: 'SESSION_EXPIRED',
        message: 'Your session has expired or is invalid. Please sign in again.'
      });
    }

    if (session.role !== 'operator') {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'INSUFFICIENT_ROLE',
        message: 'Operator privileges are required for this endpoint.'
      });
    }

    req.auth = session;
    next();
  }

  /**
   * Verify Origin/Referer on mutating cookie-authenticated browser requests.
   */
  function requireCsrfSafeOrigin(req, res, next) {
    if (SAFE_HTTP_METHODS.has(req.method)) {
      return next();
    }

    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;

    // Non-browser CLI/test callers without Origin/Referer rely on explicit cookie possession
    if (!originHeader && !refererHeader) {
      return next();
    }

    let requestOrigin = null;
    try {
      requestOrigin = new URL(originHeader || refererHeader).origin;
    } catch {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'CSRF_ORIGIN_INVALID',
        message: 'Malformed Origin or Referer header.'
      });
    }

    const allowedOrigins = getAllowedOriginsForRequest(req);
    if (!allowedOrigins.has(requestOrigin)) {
      return res.status(403).json({
        error: 'Forbidden',
        code: 'CSRF_ORIGIN_MISMATCH',
        message: 'Cross-origin state-changing request rejected.'
      });
    }

    next();
  }

  return {
    requireOperatorAuth,
    requireCsrfSafeOrigin
  };
}

module.exports = {
  createAuthMiddleware
};
