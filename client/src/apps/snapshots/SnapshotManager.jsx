/**
 * KS Sentinel 2.0 — Snapshots & Recovery Application
 * Module 17: Snapshots / Recovery
 *
 * Implements the safe recovery workflow:
 * Snapshot (Broker Grant) -> Working Tree Diff Verification -> Keep / Rollback (Step-Up HIGH).
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { eventBus, EventTypes } from '../../events/eventBus';
import { formatBytes } from '../../utils/formatters';
import {
  AppHeader,
  StatusBadge,
  AlertBanner,
  LoadingState,
  EmptyState
} from '../../ui';
import StepUpModal from '../StepUpModal';
import '../phase4Apps.css';
import './snapshotManager.css';

function statusBadgeTone(status) {
  if (status === 'KEPT') return 'ok';
  if (status === 'ROLLED_BACK') return 'warn';
  return 'info';
}

export default function SnapshotManager() {
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [snapshots, setSnapshots] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [diffData, setDiffData] = useState(null);
  const [diffLoading, setDiffLoading] = useState(false);

  const [labelInput, setLabelInput] = useState('');
  const [reasonInput, setReasonInput] = useState('');
  const [removeAdded, setRemoveAdded] = useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [pendingApproval, setPendingApproval] = useState(null);
  const [stepModalOpen, setStepModalOpen] = useState(false);
  const [stepError, setStepError] = useState(null);
  const [stepBusy, setStepBusy] = useState(false);

  const requestCounterRef = useRef(0);

  useEffect(() => {
    apiFetch('/api/workspaces')
      .then((res) => readJsonSafe(res, 'Failed to fetch workspaces'))
      .then((data) => {
        const list = Array.isArray(data) ? data : (data?.workspaces || []);
        setWorkspaces(list);
        const active = list.find((w) => w.isActive) || list[0];
        if (active) setWorkspaceId(active.id);
      })
      .catch(() => {});
  }, []);

  const loadSnapshots = useCallback(async (targetWsId = workspaceId) => {
    if (!targetWsId) {
      setSnapshots([]);
      setSelectedId('');
      setLoading(false);
      return;
    }
    const reqId = ++requestCounterRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/snapshots?workspaceId=${encodeURIComponent(targetWsId)}`);
      const data = await readJsonSafe(res, 'Failed to load recovery snapshots');
      if (requestCounterRef.current !== reqId) return;
      const list = Array.isArray(data?.snapshots) ? data.snapshots : [];
      setSnapshots(list);
      setSelectedId((prev) => {
        if (prev && list.some((s) => s.snapshotId === prev)) return prev;
        return list[0]?.snapshotId || '';
      });
    } catch (err) {
      if (requestCounterRef.current !== reqId) return;
      setSnapshots([]);
      setSelectedId('');
      setError(err?.message || 'Unable to load snapshots.');
    } finally {
      if (requestCounterRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [workspaceId]);

  useEffect(() => {
    if (workspaceId) {
      setDiffData(null);
      loadSnapshots(workspaceId);
    }
  }, [workspaceId, loadSnapshots]);

  const verifyDiff = async (targetSnapshotId = selectedId) => {
    if (!targetSnapshotId || !workspaceId) return;
    setDiffLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/snapshots/${encodeURIComponent(targetSnapshotId)}/diff?workspaceId=${encodeURIComponent(workspaceId)}`);
      const data = await readJsonSafe(res, 'Snapshot diff verification failed');
      setDiffData(data);
    } catch (err) {
      setError(err?.message || 'Unable to compute snapshot diff.');
    } finally {
      setDiffLoading(false);
    }
  };

  const queueBrokerAction = async (url, method = 'POST', bodyObj = null, failTitle = 'Snapshot request failed') => {
    setError(null);
    setNotice(null);
    try {
      const opts = { method };
      if (bodyObj !== null) {
        opts.headers = { 'Content-Type': 'application/json' };
        opts.body = JSON.stringify(bodyObj);
      }
      const res = await apiFetch(url, opts);
      const data = await readJsonSafe(res, failTitle);
      if (data?.requiresApproval && data?.request) {
        setPendingApproval(data.request);
        setStepError(null);
        setStepModalOpen(true);
      }
    } catch (err) {
      setError(err?.message || failTitle);
    }
  };

  const handleCaptureSubmit = (e) => {
    e.preventDefault();
    if (!workspaceId) return;
    queueBrokerAction(
      '/api/snapshots',
      'POST',
      {
        workspaceId,
        label: labelInput.trim() || 'Pre-Action Recovery Snapshot',
        ...(reasonInput.trim() ? { reason: reasonInput.trim() } : {})
      },
      'Snapshot capture request failed'
    );
  };

  const handleApproveBroker = async (password) => {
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
      const out = await readJsonSafe(res, 'Broker approval failed');
      setStepModalOpen(false);

      const cap = pendingApproval.capability;
      const snapId = out?.result?.snapshotId;
      if (cap === 'workspace.snapshot.create') {
        setLabelInput('');
        setReasonInput('');
        if (snapId) setSelectedId(snapId);
        setNotice(`Captured snapshot ${snapId || ''}.`.trim());
        eventBus.publish(EventTypes.SNAPSHOT_CREATED, { title: snapId || 'Snapshot captured' });
      } else if (cap === 'workspace.snapshot.keep') {
        setNotice(`Marked snapshot ${snapId || selectedId} verified and KEPT.`);
        eventBus.publish(EventTypes.SNAPSHOT_KEPT, { title: snapId || selectedId });
      } else if (cap === 'workspace.snapshot.rollback') {
        setDiffData(null);
        setNotice(`Rolled back ${out?.result?.restoredCount ?? 0} file(s) from ${snapId || selectedId}.`);
        eventBus.publish(EventTypes.SNAPSHOT_ROLLED_BACK, { title: snapId || selectedId });
      } else if (cap === 'workspace.snapshot.delete') {
        setDiffData(null);
        setNotice(`Deleted snapshot ${snapId || selectedId}.`);
        eventBus.publish(EventTypes.SNAPSHOT_DELETED, { title: snapId || selectedId });
      }

      setPendingApproval(null);
      await loadSnapshots(workspaceId);
    } catch (err) {
      setStepError(err?.message || 'Approval execution failed.');
    } finally {
      setStepBusy(false);
    }
  };

  const handleCancelBroker = async () => {
    if (pendingApproval) {
      await apiFetch(`/api/broker/requests/${encodeURIComponent(pendingApproval.id)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Canceled by operator in Snapshot Manager' })
      }).catch(() => {});
    }
    setPendingApproval(null);
    setStepModalOpen(false);
  };

  const selectedSnapshot = snapshots.find((s) => s.snapshotId === selectedId) || null;

  return (
    <div className="sm-container">
      <AppHeader
        title="SNAPSHOTS & RECOVERY"
        subtitle="Safe Pre-Action Capture • Working Tree Diff Verification • Step-Up Rollback"
        actions={(
          <>
            {workspaces.length > 0 ? (
              <select
                className="sm-select"
                aria-label="Target Workspace"
                value={workspaceId}
                onChange={(e) => setWorkspaceId(e.target.value)}
              >
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    {ws.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={!workspaceId || loading}
              onClick={() => loadSnapshots(workspaceId)}
            >
              {loading ? 'Loading...' : '↻ Refresh'}
            </button>
          </>
        )}
      />

      <form className="sm-capture-bar" onSubmit={handleCaptureSubmit}>
        <input
          type="text"
          className="sm-input"
          aria-label="Snapshot label"
          placeholder="Snapshot label (e.g. Before refactor)"
          value={labelInput}
          onChange={(e) => setLabelInput(e.target.value)}
        />
        <input
          type="text"
          className="sm-input"
          aria-label="Snapshot reason"
          placeholder="Reason (optional)"
          value={reasonInput}
          onChange={(e) => setReasonInput(e.target.value)}
        />
        <button type="submit" className="ui-btn ui-btn-primary" disabled={!workspaceId}>
          ✚ Capture Snapshot
        </button>
      </form>

      {error ? (
        <AlertBanner tone="error" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      ) : null}
      {notice ? (
        <AlertBanner tone="success" onDismiss={() => setNotice(null)}>
          {notice}
        </AlertBanner>
      ) : null}

      <div className="sm-split">
        <div className="sm-panel" aria-label="Snapshot History List">
          <div className="sm-panel-title">Stored Snapshots ({snapshots.length})</div>
          {loading && snapshots.length === 0 ? (
            <LoadingState label="Loading recovery snapshots from host agent..." />
          ) : snapshots.length === 0 ? (
            <EmptyState
              title="No Snapshots Yet"
              description="Capture a pre-action snapshot before modifying or refactoring project files."
            />
          ) : (
            <div className="sm-list" role="listbox" aria-label="Snapshots">
              {snapshots.map((snap) => {
                const isSel = selectedId === snap.snapshotId;
                return (
                  <button
                    key={snap.snapshotId}
                    type="button"
                    role="option"
                    aria-selected={isSel}
                    className={`sm-card ${isSel ? 'selected' : ''}`}
                    onClick={() => {
                      setSelectedId(snap.snapshotId);
                      setDiffData(null);
                    }}
                  >
                    <div className="sm-row">
                      <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{snap.label}</strong>
                      <StatusBadge tone={statusBadgeTone(snap.status)}>{snap.status}</StatusBadge>
                    </div>
                    <div className="sm-meta">
                      {snap.fileCount} files • {formatBytes(snap.totalBytes)}
                      {snap.git?.branch ? ` • Branch: ${snap.git.branch}` : ''}
                    </div>
                    <div className="sm-meta">{snap.snapshotId}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="sm-panel" aria-label="Snapshot Verification & Recovery">
          <div className="sm-panel-title">Verification &amp; Recovery</div>
          {!selectedSnapshot ? (
            <EmptyState
              title="Select a Snapshot"
              description="Choose a snapshot to compare working-tree changes, keep verified state, or roll back files."
            />
          ) : (
            <>
              <div className="sm-row">
                <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '13px' }}>{selectedSnapshot.label}</strong>
                <StatusBadge tone={statusBadgeTone(selectedSnapshot.status)}>{selectedSnapshot.status}</StatusBadge>
              </div>
              <div className="sm-meta">
                Root: {selectedSnapshot.rootPath}
                <br />
                Created: {selectedSnapshot.createdAt} • {selectedSnapshot.fileCount} files ({formatBytes(selectedSnapshot.totalBytes)})
              </div>

              <label className="sm-checkbox">
                <input
                  type="checkbox"
                  checked={removeAdded}
                  onChange={(e) => setRemoveAdded(e.target.checked)}
                />
                <span>Also remove newly added non-sensitive files during rollback</span>
              </label>

              <div className="sm-row" style={{ justifyContent: 'flex-start' }}>
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  disabled={diffLoading}
                  onClick={() => verifyDiff(selectedSnapshot.snapshotId)}
                >
                  {diffLoading ? 'Checking...' : '◎ Verify Diff'}
                </button>
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => queueBrokerAction(
                    `/api/snapshots/${encodeURIComponent(selectedSnapshot.snapshotId)}/keep`,
                    'POST',
                    { workspaceId },
                    'Snapshot keep request failed'
                  )}
                >
                  ✓ Keep
                </button>
                <button
                  type="button"
                  className="ui-btn ui-btn-danger"
                  onClick={() => queueBrokerAction(
                    `/api/snapshots/${encodeURIComponent(selectedSnapshot.snapshotId)}/rollback`,
                    'POST',
                    { workspaceId, removeAdded },
                    'Snapshot rollback request failed'
                  )}
                >
                  ↺ Rollback (Step-Up)
                </button>
                <button
                  type="button"
                  className="ui-btn"
                  onClick={() => queueBrokerAction(
                    `/api/snapshots/${encodeURIComponent(selectedSnapshot.snapshotId)}?workspaceId=${encodeURIComponent(workspaceId)}`,
                    'DELETE',
                    null,
                    'Snapshot delete request failed'
                  )}
                >
                  Delete
                </button>
              </div>

              {diffData ? (
                <div className="sm-diff-group">
                  <div className="sm-row">
                    <span className="sm-panel-title">Working Tree Diff ({diffData.totalChanges} Changes)</span>
                    <StatusBadge tone={diffData.totalChanges === 0 ? 'ok' : 'warn'}>
                      {diffData.unchangedCount} Unchanged
                    </StatusBadge>
                  </div>
                  {diffData.totalChanges === 0 ? (
                    <div className="sm-meta">Working tree matches this snapshot cleanly.</div>
                  ) : (
                    <>
                      {diffData.modified?.length > 0 ? (
                        <div>
                          <div className="sm-meta" style={{ color: 'var(--accent-amber)' }}>Modified ({diffData.modified.length}):</div>
                          <ul className="sm-diff-files">
                            {diffData.modified.map((f) => <li key={f}>{f}</li>)}
                          </ul>
                        </div>
                      ) : null}
                      {diffData.deleted?.length > 0 ? (
                        <div>
                          <div className="sm-meta" style={{ color: 'var(--accent-red)' }}>Deleted ({diffData.deleted.length}):</div>
                          <ul className="sm-diff-files">
                            {diffData.deleted.map((f) => <li key={f}>{f}</li>)}
                          </ul>
                        </div>
                      ) : null}
                      {diffData.added?.length > 0 ? (
                        <div>
                          <div className="sm-meta" style={{ color: 'var(--accent-green)' }}>Added ({diffData.added.length}):</div>
                          <ul className="sm-diff-files">
                            {diffData.added.map((f) => <li key={f}>{f}</li>)}
                          </ul>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      <StepUpModal
        open={stepModalOpen}
        title={pendingApproval ? `Approve ${pendingApproval.capability}` : 'Approve Snapshot Operation'}
        description={
          pendingApproval
            ? `Risk Tier: ${pendingApproval.riskTier}${pendingApproval.reason ? ` — ${pendingApproval.reason}` : ''}`
            : ''
        }
        requirePassword={Boolean(pendingApproval?.requireStepUp)}
        confirmLabel={pendingApproval?.requireStepUp ? 'Verify & Execute Rollback' : 'Approve & Execute'}
        busy={stepBusy}
        error={stepError}
        onConfirm={handleApproveBroker}
        onCancel={handleCancelBroker}
      />
    </div>
  );
}
