import React from 'react';
import { WindowProvider } from './window/windowStore';
import Desktop from './shell/Desktop';
import { AuthProvider, useAuth } from './auth/AuthContext';
import LoginScreen from './auth/LoginScreen';

/**
 * KS Sentinel 2.0 — Application Root
 * Module 1: Web OS Shell + SEC-AUTH-01 Operator Auth Gate
 */
function AuthenticatedShell() {
  const { authState } = useAuth();

  if (authState === 'loading') {
    return (
      <div className="auth-loading-screen">
        <div className="auth-loading-badge">⬡ Verifying KS Sentinel Session...</div>
      </div>
    );
  }

  if (authState !== 'authenticated') {
    return <LoginScreen />;
  }

  return (
    <WindowProvider>
      <Desktop />
    </WindowProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AuthenticatedShell />
    </AuthProvider>
  );
}
