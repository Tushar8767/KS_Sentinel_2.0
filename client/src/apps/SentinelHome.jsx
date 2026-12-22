import React from 'react';

/**
 * Sentinel Home — Welcome & Architecture Status
 * Module 1 application updated in Phase 5 / P5-3 to match verified Phases 0-4 readiness.
 */
export default function SentinelHome() {
  return (
    <div className="app-sentinel-home">
      <div className="app-section">
        <h2 className="app-heading">Welcome to KS Sentinel 2.0</h2>
        <p className="app-text">
          Web-based Virtual Operating Environment providing policy-controlled,
          authenticated remote access to authorized local-machine resources.
        </p>
      </div>

      <div className="app-section">
        <h3 className="app-subheading">Architecture</h3>
        <pre className="app-diagram">
{`Web OS Client (React 18 + Vite)
        ↓  (HttpOnly Session + CSRF Origin Guard)
Express Gateway (Policy Engine + Execution Broker)
        ↓  (Authenticated HMAC WebSocket + Signed Grants)
Local Sentinel Agent (Windows)
        ↓  (Containment + Sensitive-File Policy)
Authorized Capabilities`}
        </pre>
      </div>

      <div className="app-section">
        <h3 className="app-subheading">Module &amp; Phase Status</h3>
        <div className="app-status-grid">
          <div className="app-status-row">
            <span className="app-status-label">Phases 0–3 — Security, WebSocket Tunnel &amp; Web OS Hardening</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 1–7A — Shell, Dashboard, Agent, Workspaces, Projects &amp; Files</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">P4-1 &amp; P4-2 — Policy Engine &amp; Signed Execution Broker</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">P4-3, P4-4 &amp; P4-5 — Multi-Machine, Controlled Git &amp; AI Center</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">P4-6 — Rakshak Security Telemetry Integration</span>
            <span className="app-status-value app-status-pending">DEFERRED (UNKNOWN)</span>
          </div>
        </div>
      </div>

      <div className="app-section">
        <h3 className="app-subheading">Core Principles</h3>
        <ul className="app-list">
          <li>Local-first architecture</li>
          <li>Least privilege access</li>
          <li>Explicit human authorization (+ Password Step-Up for HIGH risk)</li>
          <li>AI is not authority (proposals only)</li>
          <li>Capability-based security with independent Agent enforcement</li>
        </ul>
      </div>
    </div>
  );
}
