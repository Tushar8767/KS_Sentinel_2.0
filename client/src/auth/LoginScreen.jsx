/**
 * KS Sentinel 2.0 — Operator Login Screen
 * Phase 0 / SEC-AUTH-01
 */

import React, { useState } from 'react';
import { useAuth } from './AuthContext';

export default function LoginScreen() {
  const { login, configured, sessionNotice } = useAuth();
  const [username, setUsername] = useState('operator');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) return;

    try {
      setSubmitting(true);
      setError(null);
      await login(username.trim(), password);
      setPassword('');
    } catch (err) {
      setError(err.message || 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-login-screen">
      <div className="auth-login-card">
        <div className="auth-brand-header">
          <span className="auth-brand-logo">⬡</span>
          <div>
            <div className="auth-brand-title">KS SENTINEL 2.0</div>
            <div className="auth-brand-subtitle">Secure Operator Control Plane</div>
          </div>
        </div>

        {!configured && (
          <div className="auth-banner auth-banner-warning">
            Gateway authentication is not configured. Set <code>AUTH_PASSWORD_HASH</code> or <code>AUTH_PASSWORD</code> on the server.
          </div>
        )}

        {sessionNotice && (
          <div className="auth-banner auth-banner-info">
            {sessionNotice}
          </div>
        )}

        {error && (
          <div className="auth-banner auth-banner-error">
            ⚠ {error}
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label className="auth-label" htmlFor="sentinel-username">Operator Username</label>
            <input
              id="sentinel-username"
              type="text"
              className="auth-input"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoComplete="username"
              required
            />
          </div>

          <div className="auth-field">
            <label className="auth-label" htmlFor="sentinel-password">Passphrase</label>
            <input
              id="sentinel-password"
              type="password"
              className="auth-input"
              placeholder="Enter operator passphrase"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              required
            />
          </div>

          <button
            type="submit"
            className="auth-submit-btn"
            disabled={submitting || !username.trim() || !password}
          >
            {submitting ? 'Authenticating...' : 'Sign In to Gateway'}
          </button>
        </form>

        <div className="auth-footer-note">
          <span>🛡</span>
          <span>Session protected via HttpOnly SameSite=Strict cookie</span>
        </div>
      </div>
    </div>
  );
}
