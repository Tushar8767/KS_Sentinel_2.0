/**
 * KS Sentinel 2.0 — Operator Authentication Routes
 * Phase 0 / SEC-AUTH-01
 *
 * Exposes:
 * - GET  /api/auth/session
 * - POST /api/auth/login
 * - POST /api/auth/logout
 */

const express = require('express');

function createAuthRouter(authService, { requireCsrfSafeOrigin, auditLogger = null }) {
  const router = express.Router();

  function recordAudit(entry) {
    if (auditLogger && typeof auditLogger.record === 'function') {
      auditLogger.record(entry);
    }
  }

  // Check current session state without emitting 401 noise on boot
  router.get('/session', (req, res) => {
    const token = authService.extractTokenFromRequest(req);
    const session = token ? authService.verifySession(token) : null;

    if (!session) {
      return res.status(200).json({
        authenticated: false,
        configured: authService.isConfigured(),
        user: null
      });
    }

    return res.status(200).json({
      authenticated: true,
      configured: true,
      user: {
        username: session.username,
        role: session.role
      },
      expiresAt: session.expiresAt
    });
  });

  // Authenticate operator and issue fresh HttpOnly opaque session cookie
  router.post('/login', requireCsrfSafeOrigin, (req, res) => {
    const { username, password } = req.body || {};

    if (!username || typeof username !== 'string' || !password || typeof password !== 'string') {
      return res.status(400).json({
        error: 'Invalid Request',
        code: 'CREDENTIALS_REQUIRED',
        message: 'Username and password are required.'
      });
    }

    let isValid = false;
    try {
      isValid = authService.authenticate(username, password);
    } catch (err) {
      const status = err.status || 503;
      recordAudit({
        event: 'auth.login.failure',
        actor: username,
        role: 'operator',
        outcome: 'error',
        target: '/api/auth/login',
        status,
        detail: { code: err.code || 'AUTH_UNAVAILABLE' }
      });
      return res.status(status).json({
        error: 'Authentication Unavailable',
        code: err.code || 'AUTH_UNAVAILABLE',
        message: err.message
      });
    }

    if (!isValid) {
      recordAudit({
        event: 'auth.login.failure',
        actor: username,
        role: 'operator',
        outcome: 'denied',
        target: '/api/auth/login',
        status: 401,
        detail: { code: 'INVALID_CREDENTIALS' }
      });
      return res.status(401).json({
        error: 'Invalid Credentials',
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid username or password.'
      });
    }

    // Rotate any existing session presented on login to prevent session fixation
    const existingToken = authService.extractTokenFromRequest(req);
    if (existingToken) {
      authService.revokeSession(existingToken);
    }

    const session = authService.createSession(authService.username);
    res.setHeader('Set-Cookie', authService.buildSessionCookie(session.token, session.maxAgeSeconds, req));
    recordAudit({
      event: 'auth.login.success',
      actor: authService.username,
      role: 'operator',
      outcome: 'success',
      target: '/api/auth/login',
      status: 200
    });

    return res.status(200).json({
      authenticated: true,
      user: {
        username: session.username,
        role: session.role
      },
      expiresAt: session.expiresAt
    });
  });

  // Revoke server-side session and clear browser cookie
  router.post('/logout', requireCsrfSafeOrigin, (req, res) => {
    const token = authService.extractTokenFromRequest(req);
    const verified = token ? authService.verifySession(token) : null;
    if (token) {
      authService.revokeSession(token);
    }
    res.setHeader('Set-Cookie', authService.buildClearCookie(req));
    recordAudit({
      event: 'auth.logout',
      actor: verified?.username || 'anonymous',
      role: 'operator',
      outcome: 'success',
      target: '/api/auth/logout',
      status: 200
    });
    return res.status(200).json({
      authenticated: false,
      user: null
    });
  });

  return router;
}

module.exports = {
  createAuthRouter
};
