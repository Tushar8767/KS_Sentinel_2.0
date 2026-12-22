/**
 * KS Sentinel 2.0 — Controlled Git Center
 * Phase 4 / P4-7
 *
 * Read operations query `/api/git/*` directly; write operations enqueue through
 * Execution Broker (`202 PENDING_APPROVAL`) with inline human approval (+ step-up on HIGH).
 */

import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { eventBus, EventTypes } from '../../events/eventBus';
import { AppHeader, AlertBanner } from '../../ui';
import StepUpModal from '../StepUpModal';
import '../phase4Apps.css';

export default function GitCenter() {
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [tab, setTab] = useState('status');
  const [statusData, setStatusData] = useState(null);
  const [diffData, setDiffData] = useState(null);
  const [logData, setLogData] = useState([]);
  const [branchesData, setBranchesData] = useState([]);
  const [remotesData, setRemotesData] = useState([]);

  const [commitMsg, setCommitMsg] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [stageInput, setStageInput] = useState('');
  const [pendingApproval, setPendingApproval] = useState(null);
  const [stepModalOpen, setStepModalOpen] = useState(false);
  const [stepError, setStepError] = useState(null);
  const [stepBusy, setStepBusy] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    apiFetch('/api/workspaces')
      .then((res) => readJsonSafe(res, 'Failed to load workspaces'))
      .then((data) => {
        const list = Array.isArray(data) ? data : (data?.workspaces || []);
        setWorkspaces(list);
        const active = list.find((w) => w.isActive) || list[0];
        if (active) setWorkspaceId(active.id);
      })
      .catch(() => {});
  }, []);

  const loadGitData = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const q = `workspaceId=${encodeURIComponent(workspaceId)}`;
      const [stRes, brRes, lgRes, rmRes, dfRes] = await Promise.all([
        apiFetch(`/api/git/status?${q}`),
        apiFetch(`/api/git/branches?${q}`),
        apiFetch(`/api/git/log?${q}&limit=20`),
        apiFetch(`/api/git/remotes?${q}`),
        apiFetch(`/api/git/diff?${q}`)
      ]);
      const st = await readJsonSafe(stRes, 'Git status failed');
      setStatusData(st);

      const br = await readJsonSafe(brRes, 'Git branches failed').catch(() => null);
      if (br) setBranchesData(br.branches || []);

      const lg = await readJsonSafe(lgRes, 'Git log failed').catch(() => null);
      if (lg) setLogData(lg.commits || []);

      const rm = await readJsonSafe(rmRes, 'Git remotes failed').catch(() => null);
      if (rm) setRemotesData(rm.remotes || []);

      const df = await readJsonSafe(dfRes, 'Git diff failed').catch(() => null);
      if (df) setDiffData(df);
    } catch (err) {
      setStatusData(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [workspaceId]);

  useEffect(() => {
    loadGitData();
  }, [loadGitData]);

  const queueMutation = async (endpoint, payload) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch(`/api/git/${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId, ...payload })
      });
      const data = await readJsonSafe(res, `Git ${endpoint} request failed`);
      if (data?.requiresApproval && data?.request) {
        setPendingApproval(data.request);
        setStepError(null);
        setStepModalOpen(true);
        eventBus.publish(EventTypes.GIT_ACTION_QUEUED, { title: data.request.capability });
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const handleApproveQueued = async (password) => {
    if (!pendingApproval) return;
    setStepBusy(true);
    setStepError(null);
    try {
      const body = pendingApproval.requireStepUp ? { stepUpPassword: password } : {};
      const res = await apiFetch(`/api/broker/requests/${encodeURIComponent(pendingApproval.id)}/approve`, {
        method: 'POST',
        skipUnauthorizedHandler: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      await readJsonSafe(res, 'Execution Broker approval failed');
      setStepModalOpen(false);
      setNotice(`Executed ${pendingApproval.capability}.`);
      eventBus.publish(EventTypes.GIT_ACTION_EXECUTED, { title: pendingApproval.capability });
      setPendingApproval(null);
      if (pendingApproval.capability === 'workspace.git.commit') setCommitMsg('');
      if (pendingApproval.capability === 'workspace.git.branch.create') setNewBranch('');
      if (pendingApproval.capability === 'workspace.git.stage') setStageInput('');
      await loadGitData();
    } catch (err) {
      setStepError(err.message);
    } finally {
      setStepBusy(false);
    }
  };

  const handleCancelQueued = async () => {
    if (pendingApproval) {
      await apiFetch(`/api/broker/requests/${encodeURIComponent(pendingApproval.id)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Cancelled by operator in Git Center' })
      }).catch(() => {});
    }
    setStepModalOpen(false);
    setPendingApproval(null);
  };

  return (
    <div className="p4-container">
      <AppHeader
        title="CONTROLLED GIT CENTER"
        accent="purple"
        subtitle="Host Git CLI via Agent • Mutations gated by Execution Broker & Signed Grants"
        actions={(
          <>
            <select
              className="p4-select"
              style={{ width: 'auto', minWidth: '180px' }}
              aria-label="Select Workspace for Git"
              value={workspaceId}
              onChange={(e) => setWorkspaceId(e.target.value)}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>{ws.name}</option>
              ))}
            </select>
            <button type="button" className="p4-btn" onClick={loadGitData} disabled={loading}>
              {loading ? 'Loading...' : '↻ Refresh'}
            </button>
          </>
        )}
      />

      {error ? <AlertBanner tone="error" onDismiss={() => setError(null)}>{error}</AlertBanner> : null}
      {notice ? <AlertBanner tone="info" onDismiss={() => setNotice(null)}>{notice}</AlertBanner> : null}

      <div className="p4-row">
        <div className="p4-tabs">
          {['status', 'diff', 'log', 'branches', 'remotes'].map((t) => (
            <button
              key={t}
              type="button"
              className={`p4-btn ${tab === t ? 'p4-btn-active' : ''}`}
              onClick={() => setTab(t)}
            >
              {t.toUpperCase()}
            </button>
          ))}
        </div>
        {statusData ? (
          <div className="p4-actions">
            <span className="p4-badge p4-badge-ok">Branch: {statusData.branch}</span>
            <button type="button" className="p4-btn" onClick={() => queueMutation('pull', {})}>Pull (--ff-only)</button>
            <button type="button" className="p4-btn p4-btn-primary" onClick={() => queueMutation('push', {})}>Push (Step-Up)</button>
          </div>
        ) : null}
      </div>

      <div className="p4-panel">
        {tab === 'status' && statusData ? (
          <div className="p4-list">
            <div className="p4-grid">
              <div className="p4-card">
                <div className="p4-panel-title">Stage Path(s)</div>
                <input
                  type="text"
                  className="p4-input"
                  placeholder="Comma-separated paths (e.g. src/app.js)"
                  aria-label="Files to stage"
                  value={stageInput}
                  onChange={(e) => setStageInput(e.target.value)}
                />
                <button
                  type="button"
                  className="p4-btn"
                  disabled={!stageInput.trim()}
                  onClick={() => queueMutation('stage', { files: stageInput.split(',').map((s) => s.trim()).filter(Boolean) })}
                >
                  Stage Files
                </button>
              </div>
              <div className="p4-card">
                <div className="p4-panel-title">Commit Staged Changes</div>
                <input
                  type="text"
                  className="p4-input"
                  placeholder="Commit message"
                  aria-label="Commit message"
                  value={commitMsg}
                  onChange={(e) => setCommitMsg(e.target.value)}
                />
                <button
                  type="button"
                  className="p4-btn p4-btn-primary"
                  disabled={!commitMsg.trim()}
                  onClick={() => queueMutation('commit', { message: commitMsg.trim() })}
                >
                  Commit via Broker
                </button>
              </div>
            </div>

            <div className="p4-card">
              <div className="p4-panel-title">Staged ({statusData.staged.length})</div>
              {statusData.staged.length === 0 ? <div className="p4-subtitle">None</div> : statusData.staged.map((f) => (
                <div key={f.path} className="p4-row" style={{ fontSize: '11px' }}>
                  <span>[{f.status}] {f.path}</span>
                  <button type="button" className="p4-btn" onClick={() => queueMutation('unstage', { files: [f.path] })}>Unstage</button>
                </div>
              ))}
            </div>

            <div className="p4-card">
              <div className="p4-panel-title">Modified ({statusData.unstaged.length}) &amp; Untracked ({statusData.untracked.length})</div>
              {[...statusData.unstaged.map((f) => f.path), ...statusData.untracked].map((p) => (
                <div key={p} className="p4-row" style={{ fontSize: '11px' }}>
                  <span>{p}</span>
                  <button type="button" className="p4-btn" onClick={() => queueMutation('stage', { files: [p] })}>Stage</button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {tab === 'diff' ? (
          <pre className="p4-pre">
            {diffData?.diff || 'No unstaged working-tree diff.'}
            {diffData?.truncated ? '\n\n[Diff output truncated at 512 KB boundary]' : ''}
          </pre>
        ) : null}

        {tab === 'log' ? (
          <div className="p4-list">
            {logData.length === 0 ? <div className="p4-subtitle">No commits found.</div> : logData.map((c) => (
              <div key={c.hash} className="p4-card">
                <div className="p4-row">
                  <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '11px', color: 'var(--accent-cyan)' }}>{c.shortHash}</strong>
                  <span className="p4-subtitle">{c.author} • {new Date(c.date).toLocaleString()}</span>
                </div>
                <div style={{ fontSize: '12px' }}>{c.subject}</div>
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'branches' ? (
          <div className="p4-list">
            <div className="p4-row">
              <input
                type="text"
                className="p4-input"
                style={{ flex: 1 }}
                placeholder="New branch name (e.g. feat/ui)"
                aria-label="New branch name"
                value={newBranch}
                onChange={(e) => setNewBranch(e.target.value)}
              />
              <button
                type="button"
                className="p4-btn p4-btn-primary"
                disabled={!newBranch.trim()}
                onClick={() => queueMutation('branch', { branch: newBranch.trim(), checkout: true })}
              >
                Create &amp; Checkout
              </button>
            </div>
            {branchesData.map((b) => (
              <div key={b.name} className="p4-row p4-card">
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>
                  {b.current ? '* ' : ''}{b.name} ({b.commit})
                </span>
                {!b.current ? (
                  <button type="button" className="p4-btn" onClick={() => queueMutation('checkout', { branch: b.name })}>
                    Checkout
                  </button>
                ) : <span className="p4-badge p4-badge-ok">CURRENT</span>}
              </div>
            ))}
          </div>
        ) : null}

        {tab === 'remotes' ? (
          <div className="p4-list">
            {remotesData.length === 0 ? <div className="p4-subtitle">No remotes configured.</div> : remotesData.map((r) => (
              <div key={r.name} className="p4-card">
                <strong>{r.name}</strong>
                <div className="p4-subtitle">Fetch: {r.fetchUrl}</div>
                <div className="p4-subtitle">Push: {r.pushUrl}</div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <StepUpModal
        open={stepModalOpen}
        title={`Broker Approval: ${pendingApproval?.capability || ''}`}
        description={
          pendingApproval?.requireStepUp
            ? 'HIGH-risk or strict policy action requires operator password re-entry.'
            : 'Confirm minting a single-use Execution Grant to run this Git operation on the host agent.'
        }
        requirePassword={Boolean(pendingApproval?.requireStepUp)}
        confirmLabel="Approve & Execute"
        busy={stepBusy}
        error={stepError}
        onConfirm={handleApproveQueued}
        onCancel={handleCancelQueued}
      />
    </div>
  );
}
