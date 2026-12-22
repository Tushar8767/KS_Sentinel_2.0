/**
 * KS Sentinel 2.0 — Sentinel Workspace Manager Application
 * Module 5: Sentinel Workspace, modernized onto Phase 5 primitives & multi-agent binding (P5-4)
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { eventBus, EventTypes } from '../../events/eventBus';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { ModalDialog, AlertBanner } from '../../ui';
import './workspace.css';

export default function WorkspaceManager() {
  const [workspaces, setWorkspaces] = useState([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);

  // Create Modal State
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    description: '',
    rootPath: '',
    agentId: ''
  });
  const [machines, setMachines] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Delete Confirmation Modal State
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const createNameInputRef = useRef(null);
  const newWsBtnRef = useRef(null);

  useEffect(() => {
    if (!showCreateModal) return undefined;
    if (createNameInputRef.current && typeof createNameInputRef.current.focus === 'function') {
      createNameInputRef.current.focus();
    }
    let cancelled = false;
    apiFetch('/api/machines')
      .then((res) => readJsonSafe(res, 'Failed to fetch machines'))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.machines)) {
          setMachines(data.machines);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showCreateModal]);

  // Fetch Workspaces from Gateway
  const fetchWorkspaces = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await apiFetch('/api/workspaces');
      const data = await readJsonSafe(res, 'Failed to fetch workspaces from Gateway');
      const list = Array.isArray(data) ? data : (data.workspaces || []);
      setWorkspaces(list);
      setActiveWorkspaceId(data.activeWorkspaceId || null);

      if (list.length > 0) {
        setSelectedId((prev) => prev || data.activeWorkspaceId || list[0].id);
      }
    } catch (err) {
      setError(err.message || 'Failed to fetch workspaces from Gateway');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchWorkspaces();
  }, [fetchWorkspaces]);

  const selectedWs = workspaces.find((w) => w.id === selectedId) || null;

  const handleActivate = async (id) => {
    try {
      setError(null);
      const res = await apiFetch(`/api/workspaces/${id}/open`, { method: 'POST' });
      const updated = await readJsonSafe(res, 'Failed to activate workspace');
      setActiveWorkspaceId(id);
      setActionMessage(`Switched active workspace to "${updated.name}"`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.WORKSPACE_SWITCHED, {
        workspaceId: updated.id,
        name: updated.name,
        rootPath: updated.rootPath
      });

      fetchWorkspaces();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleClose = async (id) => {
    try {
      setError(null);
      const res = await apiFetch(`/api/workspaces/${id}/close`, { method: 'POST' });
      const updated = await readJsonSafe(res, 'Failed to close workspace');
      if (activeWorkspaceId === id) {
        setActiveWorkspaceId(null);
      }
      setActionMessage(`Workspace "${updated.name}" closed.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.WORKSPACE_CLOSED, {
        workspaceId: updated.id,
        name: updated.name
      });

      fetchWorkspaces();
    } catch (err) {
      setError(err.message);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const { id, name } = deleteTarget;
    try {
      setIsDeleting(true);
      setError(null);
      const res = await apiFetch(`/api/workspaces/${id}`, { method: 'DELETE' });
      await readJsonSafe(res, 'Failed to delete workspace');
      setActionMessage(`Workspace "${name}" removed.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.WORKSPACE_DELETED, { workspaceId: id, name });

      if (selectedId === id) {
        setSelectedId(null);
      }
      setDeleteTarget(null);
      fetchWorkspaces();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!createForm.name.trim()) return;

    try {
      setIsSubmitting(true);
      setError(null);
      const payload = {
        name: createForm.name.trim(),
        description: createForm.description.trim(),
        rootPath: createForm.rootPath.trim(),
        ...(createForm.agentId ? { agentId: createForm.agentId } : {})
      };
      const res = await apiFetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const created = await readJsonSafe(res, 'Creation failed');
      setShowCreateModal(false);
      setCreateForm({ name: '', description: '', rootPath: '', agentId: '' });
      setSelectedId(created.id);
      setActionMessage(`Workspace "${created.name}" created.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.WORKSPACE_CREATED, {
        workspaceId: created.id,
        name: created.name,
        rootPath: created.rootPath
      });

      fetchWorkspaces();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="workspace-manager-container">
      {/* 1. Header Banner */}
      <div className="workspace-header-banner">
        <div className="workspace-title-group">
          <span className="workspace-app-title">
            <span aria-hidden="true">⧉</span> SENTINEL WORKSPACE MANAGER
          </span>
          <span className="workspace-subtitle">
            Logical workspace bindings &amp; authorized agent association • Multi-Agent Ready
          </span>
        </div>

        <div className="workspace-header-actions">
          <button
            type="button"
            className="workspace-btn-secondary"
            onClick={() => fetchWorkspaces()}
            title="Refresh workspaces"
            aria-label="Refresh workspaces"
          >
            ↻ Refresh
          </button>
          <button
            ref={newWsBtnRef}
            type="button"
            className="workspace-btn-primary"
            onClick={() => setShowCreateModal(true)}
            aria-label="Create new workspace"
          >
            + New Workspace
          </button>
        </div>
      </div>

      {/* Action / Error Banners */}
      {error && (
        <div style={{ padding: '6px 16px' }}>
          <AlertBanner tone="error" onDismiss={() => setError(null)}>{error}</AlertBanner>
        </div>
      )}
      {actionMessage && (
        <div style={{ padding: '6px 16px' }}>
          <AlertBanner tone="success" onDismiss={() => setActionMessage(null)}>{actionMessage}</AlertBanner>
        </div>
      )}

      {/* 2. Content Split */}
      <div className="workspace-content-split">
        {/* Left: Workspaces List */}
        <div className="workspace-list-column">
          <div className="workspace-list-header">
            <span>AVAILABLE WORKSPACES ({workspaces.length})</span>
          </div>

          {isLoading && workspaces.length === 0 ? (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center' }}>
              Loading workspaces...
            </div>
          ) : workspaces.length === 0 ? (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center' }}>
              No workspaces defined.
            </div>
          ) : (
            <div role="listbox" aria-label="Workspaces list">
              {workspaces.map((ws) => {
                const isActive = ws.id === activeWorkspaceId;
                const isSelected = ws.id === selectedId;
                return (
                  <div
                    key={ws.id}
                    role="option"
                    tabIndex={0}
                    aria-selected={isSelected}
                    aria-label={`${ws.name}, ${isActive ? 'Active' : ws.status}`}
                    className={`workspace-card ${isSelected ? 'selected' : ''} ${isActive ? 'is-active-ws' : ''}`}
                    onClick={() => setSelectedId(ws.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(ws.id);
                      }
                    }}
                  >
                    <div className="workspace-card-title-row">
                      <span className="workspace-card-name">{ws.name}</span>
                      <span className={`workspace-pill ${isActive ? 'workspace-pill-active' : 'workspace-pill-inactive'}`}>
                        {isActive ? 'ACTIVE' : ws.status}
                      </span>
                    </div>
                    <span className="workspace-card-root" title={ws.rootPath || 'No root bound'}>
                      📁 {ws.rootPath ? ws.rootPath : '(Unbound Root)'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Workspace Details */}
        <div className="workspace-detail-column">
          {selectedWs ? (
            <>
              <div className="workspace-detail-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="workspace-detail-name">{selectedWs.name}</span>
                    <span className={`workspace-pill ${selectedWs.id === activeWorkspaceId ? 'workspace-pill-active' : 'workspace-pill-inactive'}`}>
                      {selectedWs.id === activeWorkspaceId ? 'ACTIVE WORKSPACE' : selectedWs.status}
                    </span>
                  </div>
                  <div className="workspace-detail-desc">
                    {selectedWs.description || 'No description provided.'}
                  </div>
                </div>

                <div className="workspace-detail-actions">
                  {selectedWs.id !== activeWorkspaceId ? (
                    <button
                      type="button"
                      className="workspace-action-btn-activate"
                      onClick={() => handleActivate(selectedWs.id)}
                    >
                      ✓ Activate Workspace
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="workspace-action-btn-close"
                      onClick={() => handleClose(selectedWs.id)}
                    >
                      Close Active Workspace
                    </button>
                  )}
                  {workspaces.length > 1 && (
                    <button
                      type="button"
                      className="workspace-action-btn-delete"
                      onClick={() => setDeleteTarget({ id: selectedWs.id, name: selectedWs.name })}
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Info Cards Grid */}
              <div className="workspace-info-grid">
                <div className="workspace-info-card">
                  <span className="workspace-info-card-label">Workspace Identifier</span>
                  <span className="workspace-info-card-value">{selectedWs.id}</span>
                </div>

                <div className="workspace-info-card">
                  <span className="workspace-info-card-label">
                    <span>Host Root Binding</span>
                    <span style={{ fontSize: '9px', color: 'var(--accent-cyan)' }}>
                      {selectedWs.bindingStatus?.state || 'UNBOUND'}
                    </span>
                  </span>
                  <span className="workspace-info-card-value">
                    {selectedWs.rootPath ? selectedWs.rootPath : 'No local directory bound'}
                  </span>
                </div>

                <div className="workspace-info-card">
                  <span className="workspace-info-card-label">
                    <span>Associated Agent</span>
                    <span
                      style={{
                        fontSize: '9px',
                        color: selectedWs.agentStatus?.isAgentConnected
                          ? 'var(--accent-green)'
                          : selectedWs.agentStatus?.agentState === 'OFFLINE'
                          ? 'var(--accent-red)'
                          : 'var(--text-muted)'
                      }}
                    >
                      {selectedWs.agentStatus?.isAgentConnected ? 'CONNECTED' : selectedWs.agentStatus?.agentState || 'UNBOUND'}
                    </span>
                  </span>
                  <span className="workspace-info-card-value">
                    {selectedWs.agentId ? selectedWs.agentId : 'Default Host Agent'}
                  </span>
                </div>

                <div className="workspace-info-card">
                  <span className="workspace-info-card-label">Timeline</span>
                  <span className="workspace-info-card-value" style={{ fontSize: '11px' }}>
                    Created: {new Date(selectedWs.createdAt).toLocaleDateString()}
                    {selectedWs.lastOpenedAt && ` • Opened: ${new Date(selectedWs.lastOpenedAt).toLocaleTimeString()}`}
                  </span>
                </div>
              </div>

              <div className="workspace-security-banner">
                <span style={{ fontSize: '16px' }} aria-hidden="true">🛡</span>
                <div>
                  <strong style={{ color: 'var(--text-main)', display: 'block', marginBottom: '2px' }}>
                    Security Boundary Active
                  </strong>
                  A workspace root binding establishes logical association only. Filesystem and Git capabilities are enforced independently by the host Sentinel Agent.
                </div>
              </div>
            </>
          ) : (
            <div className="workspace-detail-empty">
              <span aria-hidden="true">⧉</span>
              <span>Select a workspace to view details or create a new one.</span>
            </div>
          )}
        </div>
      </div>

      {/* 3. Create Workspace Modal */}
      <ModalDialog
        open={showCreateModal}
        title="Create Sentinel Workspace"
        titleId="ws-create-modal-title"
        busy={isSubmitting}
        onClose={() => {
          setShowCreateModal(false);
          newWsBtnRef.current?.focus?.();
        }}
      >
        <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="workspace-form-group">
            <label className="workspace-form-label" htmlFor="ws-create-name">Workspace Name *</label>
            <input
              id="ws-create-name"
              ref={createNameInputRef}
              type="text"
              required
              autoFocus
              className="workspace-form-input"
              placeholder="e.g. Sentinel Core Projects"
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
            />
          </div>

          <div className="workspace-form-group">
            <label className="workspace-form-label" htmlFor="ws-create-root">Local Host Root Path (Optional)</label>
            <input
              id="ws-create-root"
              type="text"
              className="workspace-form-input"
              placeholder="e.g. D:\Projects\MyProject"
              value={createForm.rootPath}
              onChange={(e) => setCreateForm({ ...createForm, rootPath: e.target.value })}
            />
            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
              Bound path on the local authorized machine. Directory traversal (&apos;..&apos;) is rejected.
            </span>
          </div>

          <div className="workspace-form-group">
            <label className="workspace-form-label" htmlFor="ws-create-agent">Target Machine / Agent (Optional)</label>
            <input
              id="ws-create-agent"
              type="text"
              list="ws-agent-datalist"
              className="workspace-form-input"
              placeholder="Default Active Host Agent (or pick agentId)"
              value={createForm.agentId}
              onChange={(e) => setCreateForm({ ...createForm, agentId: e.target.value })}
            />
            <datalist id="ws-agent-datalist">
              {machines.map((m) => (
                <option key={m.agentId} value={m.agentId}>
                  {m.agentName || m.agentId} ({m.connected ? 'CONNECTED' : m.state})
                </option>
              ))}
            </datalist>
          </div>

          <div className="workspace-form-group">
            <label className="workspace-form-label" htmlFor="ws-create-desc">Description (Optional)</label>
            <input
              id="ws-create-desc"
              type="text"
              className="workspace-form-input"
              placeholder="Brief note about this workspace"
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
            />
          </div>

          <div className="workspace-modal-actions">
            <button
              type="button"
              className="workspace-btn-secondary"
              disabled={isSubmitting}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="workspace-btn-primary"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Creating...' : 'Create Workspace'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* 4. Delete Confirmation Modal */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        title={`Delete Workspace "${deleteTarget?.name || ''}"?`}
        description="This removes the workspace definition from Gateway storage. Local host files remain untouched."
        busy={isDeleting}
        onClose={() => setDeleteTarget(null)}
        maxWidth="400px"
      >
        <div className="workspace-modal-actions">
          <button
            type="button"
            className="workspace-btn-secondary"
            disabled={isDeleting}
            onClick={() => setDeleteTarget(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="workspace-action-btn-delete"
            disabled={isDeleting}
            onClick={confirmDelete}
          >
            {isDeleting ? 'Deleting...' : 'Confirm Delete'}
          </button>
        </div>
      </ModalDialog>
    </div>
  );
}
