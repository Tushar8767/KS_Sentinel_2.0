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
            <span className="app-status-label">Phases 0–5 — Security, WebSocket Tunnel, Broker &amp; Web OS Shell</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 1–8 — Shell, Dashboard, Agent, Workspaces, Projects, Files (7A) &amp; Git</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 11, 21–22, 24–27 — AI Center (Cloud), Policy, Broker &amp; Multi-Machine</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 14–16 — System Center, Activity Center &amp; Project Health</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Module 17 — Snapshots &amp; Step-Up Recovery</span>
            <span className="app-status-value app-status-active">ACTIVE</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 9–10, 13 — GitHub, Notes &amp; Autonomous AI Agents</span>
            <span className="app-status-value app-status-pending">NOT IMPLEMENTED</span>
          </div>
          <div className="app-status-row">
            <span className="app-status-label">Modules 18–20, 23 &amp; Ollama — Rakshak Security &amp; Local AI</span>
            <span className="app-status-value app-status-pending">DEFERRED</span>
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
