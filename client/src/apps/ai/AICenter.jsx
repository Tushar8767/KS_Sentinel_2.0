/**
 * KS Sentinel 2.0 — Gateway AI Center
 * Phase 4 / P4-7
 *
 * Strictly enforces AI != Authority:
 * - Gateway-side providers only (local Ollama deferred)
 * - Suggested proposals appear as PENDING_APPROVAL Broker items requiring human confirmation
 */

import React, { useState, useEffect, useCallback } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { eventBus, EventTypes } from '../../events/eventBus';
import StepUpModal from '../StepUpModal';
import '../phase4Apps.css';

export default function AICenter() {
  const [aiStatus, setAiStatus] = useState(null);
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState('');
  const [prompt, setPrompt] = useState('');
  const [filesInput, setFilesInput] = useState('');
  const [includeGitStatus, setIncludeGitStatus] = useState(true);
  const [includeMachineInfo, setIncludeMachineInfo] = useState(false);

  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState(null);

  const [approveItem, setApproveItem] = useState(null);
  const [stepError, setStepError] = useState(null);
  const [stepBusy, setStepBusy] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const [stRes, wsRes] = await Promise.all([
        apiFetch('/api/ai/status'),
        apiFetch('/api/workspaces')
      ]);
      const st = await readJsonSafe(stRes, 'Failed to check AI Center status').catch(() => null);
      if (st) setAiStatus(st);

      const ws = await readJsonSafe(wsRes, 'Failed to load workspaces').catch(() => null);
      if (ws) {
        const list = Array.isArray(ws) ? ws : (ws?.workspaces || []);
        setWorkspaces(list);
        const active = list.find((w) => w.isActive) || list[0];
        if (active && !workspaceId) setWorkspaceId(active.id);
      }
    } catch {
      // Ignore boot check failures
    }
  }, [workspaceId]);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const handleSend = async (e) => {
    e.preventDefault();
    if (!prompt.trim() || sending) return;
    setSending(true);
    setError(null);

    const fileList = filesInput.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 5);
    try {
      const res = await apiFetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          ...(conversationId ? { conversationId } : {}),
          ...(workspaceId ? { workspaceId } : {}),
          contextRefs: {
            ...(fileList.length > 0 ? { files: fileList } : {}),
            includeGitStatus,
            includeMachineInfo
          }
        })
      });
      const data = await readJsonSafe(res, 'AI chat request failed');

      setConversationId(data.conversationId);
      setMessages((prev) => [
        ...prev,
        { role: 'user', content: prompt.trim() },
        { role: 'assistant', content: data.reply, proposals: data.proposals || [] }
      ]);
      setPrompt('');
      eventBus.publish(EventTypes.AI_CHAT_COMPLETED, { title: data.provider });
    } catch (err) {
      setError(err.message);
    } finally {
      setSending(false);
    }
  };

  const handleApproveProposal = async (password) => {
    if (!approveItem) return;
    setStepBusy(true);
    setStepError(null);
    try {
      const body = approveItem.requireStepUp ? { stepUpPassword: password } : {};
      const res = await apiFetch(`/api/broker/requests/${encodeURIComponent(approveItem.id)}/approve`, {
        method: 'POST',
        skipUnauthorizedHandler: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await readJsonSafe(res, 'Approval failed');
      eventBus.publish(EventTypes.BROKER_REQUEST_APPROVED, { title: approveItem.capability });
      setMessages((prev) =>
        prev.map((m) =>
          m.proposals
            ? {
                ...m,
                proposals: m.proposals.map((p) =>
                  p.request?.id === approveItem.id ? { ...p, request: data.request } : p
                )
              }
            : m
        )
      );
      setApproveItem(null);
    } catch (err) {
      setStepError(err.message);
    } finally {
      setStepBusy(false);
    }
  };

  return (
    <div className="p4-container">
      <div className="p4-header">
        <div>
          <div className="p4-title">AI CENTER (GATEWAY PROVIDERS)</div>
          <div className="p4-subtitle">
            AI ≠ Authority • Proposals require Broker approval • Local Ollama: Deferred
          </div>
        </div>
        <div className="p4-actions">
          <span className={`p4-badge ${aiStatus?.configured ? 'p4-badge-ok' : 'p4-badge-warn'}`}>
            {aiStatus?.configured ? `${aiStatus.provider.toUpperCase()}: ${aiStatus.model}` : 'UNCONFIGURED (Set AI_API_KEY)'}
          </span>
        </div>
      </div>

      {error ? <div className="p4-error" role="alert">{error}</div> : null}

      <div className="p4-split">
        <div className="p4-panel">
          <div className="p4-panel-title">Authorized Context Scope</div>
          <select
            className="p4-select"
            aria-label="AI Context Workspace"
            value={workspaceId}
            onChange={(e) => setWorkspaceId(e.target.value)}
          >
            <option value="">No Workspace Context</option>
            {workspaces.map((ws) => (
              <option key={ws.id} value={ws.id}>{ws.name}</option>
            ))}
          </select>

          <input
            type="text"
            className="p4-input"
            placeholder="Files (e.g. README.md, src/app.js)"
            aria-label="Context file paths"
            value={filesInput}
            onChange={(e) => setFilesInput(e.target.value)}
          />

          <label className="p4-row" style={{ fontSize: '11px', justifyContent: 'flex-start' }}>
            <input type="checkbox" checked={includeGitStatus} onChange={(e) => setIncludeGitStatus(e.target.checked)} />
            <span>Include Git Status</span>
          </label>
          <label className="p4-row" style={{ fontSize: '11px', justifyContent: 'flex-start' }}>
            <input type="checkbox" checked={includeMachineInfo} onChange={(e) => setIncludeMachineInfo(e.target.checked)} />
            <span>Include Machine Telemetry</span>
          </label>

          <div className="p4-card" style={{ marginTop: 'auto' }}>
            <div className="p4-subtitle">Sensitive files (.env, keys, .git) are automatically blocked by PolicyEngine &amp; Agent before reaching AI.</div>
          </div>
        </div>

        <div className="p4-panel">
          <div className="p4-panel-title">Conversation</div>
          <div className="p4-list" style={{ flex: 1, overflow: 'auto' }}>
            {messages.length === 0 ? (
              <div className="p4-subtitle">
                Ask for workspace analysis, code review, or Git planning. Any suggested actions enter the Execution Broker for your explicit approval.
              </div>
            ) : messages.map((m, idx) => (
              <div key={idx} className="p4-card">
                <div className="p4-panel-title">{m.role === 'user' ? 'Operator' : 'AI Assistant'}</div>
                <pre className="p4-pre">{m.content}</pre>
                {Array.isArray(m.proposals) && m.proposals.length > 0 ? (
                  <div className="p4-list">
                    {m.proposals.map((prop, pIdx) => (
                      <div key={pIdx} className="p4-card" style={{ borderColor: prop.accepted ? 'var(--accent-cyan)' : 'var(--accent-red)' }}>
                        {prop.accepted && prop.request ? (
                          <div className="p4-row">
                            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '11px' }}>
                              Proposal: {prop.request.capability} ({prop.request.status})
                            </span>
                            {prop.request.status === 'PENDING_APPROVAL' ? (
                              <button
                                type="button"
                                className="p4-btn p4-btn-primary"
                                onClick={() => {
                                  setStepError(null);
                                  setApproveItem(prop.request);
                                }}
                              >
                                {prop.request.requireStepUp ? 'Approve (Step-Up)' : 'Approve'}
                              </button>
                            ) : null}
                          </div>
                        ) : (
                          <div className="p4-error">Blocked Proposal ({prop.capability}): {prop.error}</div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
          </div>

          <form onSubmit={handleSend} className="p4-list">
            <textarea
              className="p4-textarea"
              placeholder="Ask AI Center about the selected workspace..."
              aria-label="AI prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="p4-actions" style={{ justifyContent: 'flex-end' }}>
              <button type="submit" className="p4-btn p4-btn-primary" disabled={sending || !prompt.trim()}>
                {sending ? 'Sending...' : 'Send to Gateway AI'}
              </button>
            </div>
          </form>
        </div>
      </div>

      <StepUpModal
        open={Boolean(approveItem)}
        title={`Approve AI Proposal: ${approveItem?.capability || ''}`}
        description="AI proposals require explicit human approval before a single-use Execution Grant is issued."
        requirePassword={Boolean(approveItem?.requireStepUp)}
        confirmLabel="Approve & Execute"
        busy={stepBusy}
        error={stepError}
        onConfirm={handleApproveProposal}
        onCancel={() => setApproveItem(null)}
      />
    </div>
  );
}
