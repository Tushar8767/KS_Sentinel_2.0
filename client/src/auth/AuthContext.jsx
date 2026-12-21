/**
 * KS Sentinel 2.0 — Operator Authentication Context
 * Phase 0 / SEC-AUTH-01
 */

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { apiFetch, setUnauthorizedHandler } from './apiClient';
import './auth.css';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [authState, setAuthState] = useState('loading'); // 'loading' | 'authenticated' | 'unauthenticated'
  const [user, setUser] = useState(null);
  const [configured, setConfigured] = useState(true);
  const [sessionNotice, setSessionNotice] = useState(null);

  const handleUnauthorized = useCallback(() => {
    setUser(null);
    setAuthState((prev) => {
      if (prev === 'authenticated') {
        setSessionNotice('Your operator session expired or was signed out. Please sign in again.');
      }
      return 'unauthenticated';
    });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(handleUnauthorized);
    return () => setUnauthorizedHandler(null);
  }, [handleUnauthorized]);

  const checkSession = useCallback(async () => {
    try {
      const res = await apiFetch('/api/auth/session', { skipUnauthorizedHandler: true });
      if (!res.ok) {
        setAuthState('unauthenticated');
        setUser(null);
        return;
      }
      const data = await res.json();
      setConfigured(data.configured !== false);
      if (data.authenticated && data.user) {
        setUser(data.user);
        setAuthState('authenticated');
        setSessionNotice(null);
      } else {
        setUser(null);
        setAuthState('unauthenticated');
      }
    } catch {
      setUser(null);
      setAuthState('unauthenticated');
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  const login = useCallback(async (username, password) => {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      skipUnauthorizedHandler: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.message || `Authentication failed (${res.status})`);
    }

    setUser(data.user);
    setConfigured(true);
    setSessionNotice(null);
    setAuthState('authenticated');
    return data;
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        skipUnauthorizedHandler: true
      });
    } finally {
      setUser(null);
      setSessionNotice('Signed out cleanly.');
      setAuthState('unauthenticated');
    }
  }, []);

  return (
    <AuthContext.Provider
      value={{
        authState,
        user,
        configured,
        sessionNotice,
        login,
        logout,
        checkSession
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
