/**
 * KS Sentinel 2.0 — Multi-Machine Management Center
 * Phase 4 / P4-7
 */

import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { telemetryStore } from '../../services/telemetryStore';
import { eventBus, EventTypes } from '../../events/eventBus';
import { AppHeader, AlertBanner } from '../../ui';
import StepUpModal from '../StepUpModal';
import '../phase4Apps.css';

export default function MachineManager() {
  const [machines, setMachines] = useState([]);
  const [multiEnabled, setMultiEnabled] = useState(false);
  const [selectedId, setSelectedId] = useState(() => telemetryStore.getAgentId());
  const [selectedInfo, setSelectedInfo] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [enrollOpen, setEnrollOpen] = useState(false);
  const [enrollId, setEnrollId] = useState('');
  const [enrollName, setEnrollName] = useState('');
  const [enrollResult, setEnrollResult] = useState(null);

  const [stepModal, setStepModal] = useState({ open: false, kind: null, targetId: null });
  const [stepError, setStepError] = useState(null);
  const [stepBusy, setStepBusy] = useState(false);

  const loadMachines = useCallback(async () => {
    setError(null);
    try {
      const res = await apiFetch('/api/machines');
      const data = await readJsonSafe(res, 'Failed to fetch machine list');
      const list = data?.machines || [];
      setMachines(list);
      setMultiEnabled(Boolean(data?.multiAgentEnabled));
      if (!selectedId && list.length > 0) {
        setSelectedId(list[0].agentId);
      }
    } catch (err) {
      setError(err.message);
    }
  }, [selectedId]);

  useEffect(() => {
    loadMachines();
  }, [loadMachines]);

  useEffect(() => {
    if (!selectedId) {
      setSelectedInfo(null);
      return;
    }
    let cancelled = false;
    apiFetch(`/api/machines/${encodeURIComponent(selectedId)}/info`)
      .then((res) => readJsonSafe(res, 'Failed to load machine info'))
      .then((info) => {
        if (!cancelled) {
          setSelectedInfo(info);
        }
      })
      .catch((err) => {
        if (!cancelled) setSelectedInfo({ available: false, message: err?.message || 'Unable to load machine telemetry.' });
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, machines]);

  const handleSelectMachine = (agentId) => {
    setSelectedId(agentId);
    telemetryStore.setAgentId(agentId);
  };

  const handleStepConfirm = async (password) => {
    setStepBusy(true);
    setStepError(null);
    try {
      if (stepModal.kind === 'enroll') {
        const res = await apiFetch('/api/machines/enroll', {
          method: 'POST',
          skipUnauthorizedHandler: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agentId: enrollId.trim(),
            agentName: enrollName.trim() || enrollId.trim(),
            stepUpPassword: password
          })
        });
        const data = await readJsonSafe(res, 'Agent enrollment failed');
        setEnrollResult(data);
        setEnrollOpen(false);
        setEnrollId('');
        setEnrollName('');
        setNotice(`Enrolled agent '${data.agent.agentId}'. Save the one-time secret shown below.`);
        eventBus.publish(EventTypes.MACHINE_ENROLLED, { title: data.agent.agentId });
      } else if (stepModal.kind === 'revoke') {
        const res = await apiFetch(`/api/machines/${encodeURIComponent(stepModal.targetId)}/revoke`, {
          method: 'POST',
          skipUnauthorizedHandler: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            reason: 'Revoked by operator in Machine Manager',
            stepUpPassword: password
          })
        });
        await readJsonSafe(res, 'Agent revocation failed');
        setNotice(`Revoked agent '${stepModal.targetId}' and closed active sessions.`);
        eventBus.publish(EventTypes.MACHINE_REVOKED, { title: stepModal.targetId });
      }

      setStepModal({ open: false, kind: null, targetId: null });
      await loadMachines();
    } catch (err) {
      setStepError(err.message);
    } finally {
      setStepBusy(false);
    }
  };

  return (
    <div className="p4-container">
      <AppHeader
        title="MULTI-MACHINE CENTER"
        subtitle={`Per-Agent Identity & Routing • Mode: ${multiEnabled ? 'MULTI-AGENT ENABLED' : 'SINGLE-AGENT COMPATIBILITY'}`}
        actions={(
          <>
            <button type="button" className="p4-btn p4-btn-primary" onClick={() => setEnrollOpen((v) => !v)}>
              + Enroll Machine
            </button>
            <button type="button" className="p4-btn" onClick={loadMachines}>↻ Refresh</button>
          </>
        )}
      />

      {error ? <AlertBanner tone="error" onDismiss={() => setError(null)}>{error}</AlertBanner> : null}
      {notice ? <AlertBanner tone="info" onDismiss={() => setNotice(null)}>{notice}</AlertBanner> : null}

      {enrollResult ? (
        <div className="p4-card" style={{ borderColor: 'var(--accent-green)' }}>
          <div className="p4-row">
            <strong>One-Time Agent Credential Issued ({enrollResult.agent?.agentId})</strong>
            <button type="button" className="p4-btn" onClick={() => setEnrollResult(null)}>Dismiss</button>
          </div>
          <div className="p4-subtitle">Copy this secret into the target machine&apos;s `agent/.env` (`AGENT_SECRET`). It will never be shown again.</div>
          <pre className="p4-pre">{enrollResult.agentSecret}</pre>
        </div>
      ) : null}

      {enrollOpen ? (
        <div className="p4-card">
          <div className="p4-panel-title">Enroll New Machine</div>
          <div className="p4-grid">
            <input
              type="text"
              className="p4-input"
              placeholder="agentId (e.g. laptop-02)"
              aria-label="Agent ID"
              value={enrollId}
              onChange={(e) => setEnrollId(e.target.value)}
            />
            <input
              type="text"
              className="p4-input"
              placeholder="Display Name (e.g. Work Laptop)"
              aria-label="Agent Display Name"
              value={enrollName}
              onChange={(e) => setEnrollName(e.target.value)}
            />
          </div>
          <div className="p4-actions">
            <button
              type="button"
              className="p4-btn p4-btn-primary"
              disabled={!enrollId.trim()}
              onClick={() => {
                setStepError(null);
                setStepModal({ open: true, kind: 'enroll', targetId: enrollId.trim() });
              }}
            >
              Enroll (Step-Up Required)
            </button>
            <button type="button" className="p4-btn" onClick={() => setEnrollOpen(false)}>Cancel</button>
          </div>
        </div>
      ) : null}

      <div className="p4-split">
        <div className="p4-panel">
          <div className="p4-panel-title">Registered Machines ({machines.length})</div>
          {machines.length === 0 ? (
            <div className="p4-subtitle">No agents connected or enrolled yet.</div>
          ) : (
            <div className="p4-list" role="listbox" aria-label="Sentinel machines">
              {machines.map((m) => {
                const isSel = selectedId === m.agentId;
                return (
                  <div
                    key={m.agentId}
                    role="option"
                    tabIndex={0}
                    aria-selected={isSel}
                    className={`p4-card ${isSel ? 'p4-card-selected' : ''}`}
                    style={{ cursor: 'pointer' }}
                    onClick={() => handleSelectMachine(m.agentId)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelectMachine(m.agentId);
                      }
                    }}
                  >
                    <div className="p4-row">
                      <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{m.agentName || m.agentId}</strong>
                      <span className={`p4-badge ${m.connected ? 'p4-badge-ok' : m.state === 'REVOKED' ? 'p4-badge-danger' : 'p4-badge-muted'}`}>
                        {m.state}
                      </span>
                    </div>
                    <div className="p4-subtitle">ID: {m.agentId} • Transport: {m.transport}</div>
                    {m.lastSeen ? <div className="p4-subtitle">Last seen: {new Date(m.lastSeen).toLocaleTimeString()}</div> : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p4-panel">
          <div className="p4-panel-title">Selected Machine Telemetry</div>
          {!selectedId ? (
            <div className="p4-subtitle">Select a machine to inspect telemetry or manage credentials.</div>
          ) : (
            <>
              <div className="p4-row">
                <strong style={{ fontFamily: 'var(--font-mono)' }}>{selectedId}</strong>
                <button
                  type="button"
                  className="p4-btn p4-btn-danger"
                  onClick={() => {
                    setStepError(null);
                    setStepModal({ open: true, kind: 'revoke', targetId: selectedId });
                  }}
                >
                  Revoke Credentials
                </button>
              </div>
              {selectedInfo?.available ? (
                <pre className="p4-pre">{JSON.stringify(selectedInfo, null, 2)}</pre>
              ) : (
                <div className="p4-card">
                  <div className="p4-subtitle">{selectedInfo?.message || 'MACHINE OFFLINE — Remote operations unavailable.'}</div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <StepUpModal
        open={stepModal.open}
        title={stepModal.kind === 'enroll' ? `Enroll '${stepModal.targetId}'` : `Revoke '${stepModal.targetId}'`}
        description={
          stepModal.kind === 'enroll'
            ? 'Generating a new per-agent credential requires fresh operator password verification.'
            : 'Revoking immediately disconnects active sessions and rejects future agent handshakes.'
        }
        requirePassword
        confirmLabel={stepModal.kind === 'enroll' ? 'Issue Credential' : 'Revoke Agent'}
        busy={stepBusy}
        error={stepError}
        onConfirm={handleStepConfirm}
        onCancel={() => setStepModal({ open: false, kind: null, targetId: null })}
      />
    </div>
  );
}
