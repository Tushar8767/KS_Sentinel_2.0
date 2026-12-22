/**
 * KS Sentinel 2.0 — Policy Engine & Execution Broker Center
 * Phase 4 / P4-7
 */

import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { eventBus, EventTypes } from '../../events/eventBus';
import { AppHeader, AlertBanner, StatusBadge } from '../../ui';
import StepUpModal from '../StepUpModal';
import '../phase4Apps.css';

export default function PolicyBrokerCenter() {
  const [policy, setPolicy] = useState(null);
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  const [modalState, setModalState] = useState({ open: false, kind: null, payload: null });
  const [modalError, setModalError] = useState(null);
  const [modalBusy, setModalBusy] = useState(false);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [rulesRes, brokerRes] = await Promise.all([
        apiFetch('/api/policy/rules'),
        apiFetch('/api/broker/requests')
      ]);
      const rulesData = await readJsonSafe(rulesRes, 'Failed to load policy rules');
      const brokerData = await readJsonSafe(brokerRes, 'Failed to load broker queue');

      setPolicy(rulesData);
      setRequests(brokerData?.requests || []);
    } catch (err) {
      setError(err.message || 'Unable to load Policy & Broker state.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleConfirmModal = async (password) => {
    setModalBusy(true);
    setModalError(null);
    try {
      if (modalState.kind === 'mode') {
        const res = await apiFetch('/api/policy/mode', {
          method: 'PUT',
          skipUnauthorizedHandler: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: modalState.payload.mode,
            reason: 'Updated via Policy & Broker Center',
            stepUpPassword: password
          })
        });
        await readJsonSafe(res, 'Mode update failed');
        setNotice(`Policy mode switched to ${modalState.payload.mode.toUpperCase()}.`);
        eventBus.publish(EventTypes.POLICY_MODE_UPDATED, { title: modalState.payload.mode });
      } else if (modalState.kind === 'approve') {
        const reqItem = modalState.payload;
        const body = reqItem.requireStepUp ? { stepUpPassword: password } : {};
        const res = await apiFetch(`/api/broker/requests/${encodeURIComponent(reqItem.id)}/approve`, {
          method: 'POST',
          skipUnauthorizedHandler: true,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        await readJsonSafe(res, 'Approval failed');
        setNotice(`Approved and executed ${reqItem.capability}.`);
        eventBus.publish(EventTypes.BROKER_REQUEST_APPROVED, { title: reqItem.capability });
      }

      setModalState({ open: false, kind: null, payload: null });
      await loadData();
    } catch (err) {
      setModalError(err.message || 'Step-up verification failed.');
    } finally {
      setModalBusy(false);
    }
  };

  const handleReject = async (reqItem) => {
    setError(null);
    try {
      const res = await apiFetch(`/api/broker/requests/${encodeURIComponent(reqItem.id)}/reject`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Rejected by operator in Control Center' })
      });
      await readJsonSafe(res, 'Rejection failed');
      setNotice(`Rejected ${reqItem.capability}.`);
      eventBus.publish(EventTypes.BROKER_REQUEST_REJECTED, { title: reqItem.capability });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="p4-container">
      <AppHeader
        title="POLICY ENGINE & EXECUTION BROKER"
        subtitle={
          <>
            Rakshak Telemetry: <StatusBadge tone="warn">{policy?.defaultPosture || 'UNKNOWN'} (Deferred)</StatusBadge>
            {' • '}AI ≠ Authority Enforced
          </>
        }
        actions={<button type="button" className="p4-btn" onClick={loadData}>↻ Refresh</button>}
      />

      {error ? <AlertBanner tone="error" onDismiss={() => setError(null)}>{error}</AlertBanner> : null}
      {notice ? <AlertBanner tone="info" onDismiss={() => setNotice(null)}>{notice}</AlertBanner> : null}

      <div className="p4-split">
        <div className="p4-panel">
          <div className="p4-panel-title">Policy Mode (Step-Up Required)</div>
          <div className="p4-tabs">
            {(policy?.validModes || ['standard', 'strict', 'emergency']).map((mode) => {
              const active = policy?.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  className={`p4-btn ${active ? 'p4-btn-active' : ''}`}
                  aria-pressed={active}
                  onClick={() => {
                    setModalError(null);
                    setModalState({ open: true, kind: 'mode', payload: { mode } });
                  }}
                >
                  {mode.toUpperCase()}
                </button>
              );
            })}
          </div>

          <div className="p4-card" style={{ marginTop: '6px' }}>
            <div className="p4-panel-title">Security Invariants</div>
            <div className="p4-subtitle">• Mutation Gate: {policy?.mutationGateOpen ? 'OPEN (Broker + Grant)' : 'CLOSED'}</div>
            <div className="p4-subtitle">• AI Can Auto-Execute: NO (Proposals Only)</div>
            <div className="p4-subtitle">• Unknown Capabilities: DEFAULT DENY</div>
            <div className="p4-subtitle">• HIGH Risk Actions: Password Step-Up</div>
          </div>

          <div className="p4-panel-title" style={{ marginTop: '6px' }}>
            Capability Tiers ({policy?.capabilities?.length || 0})
          </div>
          <div className="p4-list">
            {(policy?.capabilities || []).map((cap) => (
              <div key={cap.id} className="p4-row" style={{ fontSize: '11px' }}>
                <span style={{ fontFamily: 'var(--font-mono)' }}>{cap.id}</span>
                <span className={`p4-badge ${cap.riskTier === 'HIGH' ? 'p4-badge-danger' : cap.riskTier === 'MEDIUM' ? 'p4-badge-warn' : 'p4-badge-ok'}`}>
                  {cap.riskTier}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div className="p4-panel">
          <div className="p4-panel-title">Execution Broker Queue ({requests.length})</div>
          {loading ? (
            <div className="p4-subtitle">Loading Broker requests...</div>
          ) : requests.length === 0 ? (
            <div className="p4-subtitle">No pending or historical Broker requests in current Gateway session.</div>
          ) : (
            <div className="p4-list">
              {requests.map((item) => (
                <div key={item.id} className="p4-card">
                  <div className="p4-row">
                    <strong style={{ fontFamily: 'var(--font-mono)', fontSize: '12px' }}>{item.capability}</strong>
                    <div className="p4-actions">
                      <span className={`p4-badge ${item.source === 'ai' ? 'p4-badge-warn' : 'p4-badge-muted'}`}>
                        SOURCE: {item.source.toUpperCase()}
                      </span>
                      <span className={`p4-badge ${item.riskTier === 'HIGH' ? 'p4-badge-danger' : 'p4-badge-warn'}`}>
                        {item.riskTier}
                      </span>
                      <span className={`p4-badge ${item.status === 'EXECUTED' ? 'p4-badge-ok' : item.status === 'PENDING_APPROVAL' ? 'p4-badge-warn' : 'p4-badge-muted'}`}>
                        {item.status}
                      </span>
                    </div>
                  </div>
                  <div className="p4-subtitle">
                    Agent: {item.targetAgentId} • Actor: {item.actor}
                    {item.reason ? ` • Reason: ${item.reason}` : ''}
                  </div>
                  {item.error ? <div className="p4-error">{item.error}</div> : null}
                  {item.status === 'PENDING_APPROVAL' ? (
                    <div className="p4-actions">
                      <button
                        type="button"
                        className="p4-btn p4-btn-primary"
                        onClick={() => {
                          setModalError(null);
                          setModalState({ open: true, kind: 'approve', payload: item });
                        }}
                      >
                        {item.requireStepUp ? 'Approve (Password Step-Up)' : 'Approve & Execute'}
                      </button>
                      <button
                        type="button"
                        className="p4-btn p4-btn-danger"
                        onClick={() => handleReject(item)}
                      >
                        Reject
                      </button>
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <StepUpModal
        open={modalState.open}
        title={
          modalState.kind === 'mode'
            ? `Switch Policy Mode to ${modalState.payload?.mode?.toUpperCase()}`
            : `Approve ${modalState.payload?.capability}`
        }
        description={
          modalState.kind === 'mode'
            ? 'Changing Gateway security policy mode requires fresh operator password verification.'
            : modalState.payload?.requireStepUp
            ? 'This is a HIGH-risk or strict-tier action. Re-enter your operator password to mint a single-use Execution Grant.'
            : 'Confirm dispatching this single-use signed Execution Grant to the target Sentinel Agent.'
        }
        requirePassword={modalState.kind === 'mode' || Boolean(modalState.payload?.requireStepUp)}
        confirmLabel={modalState.kind === 'mode' ? 'Update Mode' : 'Approve & Execute'}
        busy={modalBusy}
        error={modalError}
        onConfirm={handleConfirmModal}
        onCancel={() => setModalState({ open: false, kind: null, payload: null })}
      />
    </div>
  );
}
