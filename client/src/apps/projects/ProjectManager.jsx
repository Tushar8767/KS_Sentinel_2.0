/**
 * KS Sentinel 2.0 — Sentinel Project Manager Application
 * Module 6: Projects, modernized onto Phase 5 primitives & accessibility in P5-4
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { eventBus, EventTypes } from '../../events/eventBus';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { ModalDialog, AlertBanner } from '../../ui';
import './projects.css';

export default function ProjectManager() {
  const [activeWorkspace, setActiveWorkspace] = useState(null);
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState(null);
  const [actionMessage, setActionMessage] = useState(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({
    name: '',
    description: '',
    rootPath: '',
    type: 'general',
    tags: ''
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const createNameInputRef = useRef(null);
  const newProjBtnRef = useRef(null);

  useEffect(() => {
    if (showCreateModal && createNameInputRef.current && typeof createNameInputRef.current.focus === 'function') {
      createNameInputRef.current.focus();
    }
  }, [showCreateModal]);

  const fetchActiveWorkspaceAndProjects = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);

      const wsRes = await apiFetch('/api/workspaces/active');
      const wsData = await readJsonSafe(wsRes, 'Workspace query failed');

      if (wsData && wsData.active && wsData.workspace) {
        setActiveWorkspace(wsData.workspace);
        const wsId = wsData.workspace.id;

        const projRes = await apiFetch(`/api/projects?workspaceId=${encodeURIComponent(wsId)}`);
        const projData = await readJsonSafe(projRes, 'Project query failed');

        const list = projData.projects || [];
        setProjects(list);
        setActiveProjectId(projData.activeProjectId || null);

        if (list.length > 0) {
          setSelectedId((prev) => {
            if (prev && list.some((p) => p.id === prev)) return prev;
            return projData.activeProjectId || list[0].id;
          });
        } else {
          setSelectedId(null);
        }
      } else {
        setActiveWorkspace(null);
        setProjects([]);
        setActiveProjectId(null);
        setSelectedId(null);
      }
    } catch (err) {
      setError(err.message || 'Failed to fetch projects from Gateway');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchActiveWorkspaceAndProjects();

    const unsubscribe = eventBus.subscribe('*', (evt) => {
      if (evt.type && (evt.type.startsWith('WORKSPACE_') || evt.type.startsWith('PROJECT_'))) {
        fetchActiveWorkspaceAndProjects();
      }
    });

    return unsubscribe;
  }, [fetchActiveWorkspaceAndProjects]);

  const selectedProj = projects.find((p) => p.id === selectedId) || null;

  const handleActivate = async (id) => {
    try {
      setError(null);
      const res = await apiFetch(`/api/projects/${id}/open`, { method: 'POST' });
      const updated = await readJsonSafe(res, 'Failed to activate project');
      setActiveProjectId(id);
      setActionMessage(`Active project set to "${updated.name}"`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.PROJECT_SWITCHED, {
        projectId: updated.id,
        name: updated.name,
        workspaceId: updated.workspaceId,
        rootPath: updated.rootPath
      });

      fetchActiveWorkspaceAndProjects();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleClose = async (id) => {
    try {
      setError(null);
      const res = await apiFetch(`/api/projects/${id}/close`, { method: 'POST' });
      const updated = await readJsonSafe(res, 'Failed to close project');
      if (activeProjectId === id) {
        setActiveProjectId(null);
      }
      setActionMessage(`Project "${updated.name}" closed.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.PROJECT_CLOSED, {
        projectId: updated.id,
        name: updated.name,
        workspaceId: updated.workspaceId
      });

      fetchActiveWorkspaceAndProjects();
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
      const res = await apiFetch(`/api/projects/${id}`, { method: 'DELETE' });
      await readJsonSafe(res, 'Failed to delete project');
      setActionMessage(`Project "${name}" removed.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.PROJECT_DELETED, {
        projectId: id,
        name,
        workspaceId: activeWorkspace ? activeWorkspace.id : null
      });

      if (selectedId === id) {
        setSelectedId(null);
      }
      setDeleteTarget(null);
      fetchActiveWorkspaceAndProjects();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!createForm.name.trim() || !activeWorkspace) return;

    try {
      setIsSubmitting(true);
      setError(null);

      const payload = {
        workspaceId: activeWorkspace.id,
        name: createForm.name.trim(),
        description: createForm.description.trim(),
        rootPath: createForm.rootPath.trim(),
        metadata: {
          type: createForm.type,
          tags: createForm.tags
            ? createForm.tags.split(',').map((t) => t.trim()).filter(Boolean)
            : []
        }
      };

      const res = await apiFetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      const created = await readJsonSafe(res, 'Creation failed');
      setShowCreateModal(false);
      setCreateForm({ name: '', description: '', rootPath: '', type: 'general', tags: '' });
      setSelectedId(created.id);
      setActionMessage(`Project "${created.name}" created.`);
      setTimeout(() => setActionMessage(null), 3500);

      eventBus.publish(EventTypes.PROJECT_CREATED, {
        projectId: created.id,
        name: created.name,
        workspaceId: created.workspaceId,
        rootPath: created.rootPath
      });

      fetchActiveWorkspaceAndProjects();
    } catch (err) {
      setError(err.message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="project-manager-container">
      {/* 1. Header Banner */}
      <div className="project-header-banner">
        <div className="project-title-group">
          <span className="project-app-title">
            <span aria-hidden="true">◲</span> SENTINEL PROJECTS MANAGER
          </span>
          <span className="project-subtitle">
            Logical project units &amp; workspace lifecycle management • Module 6
          </span>
        </div>

        <div className="project-header-actions">
          <button
            type="button"
            className="project-btn-secondary"
            onClick={fetchActiveWorkspaceAndProjects}
            title="Refresh projects"
          >
            ↻ Refresh
          </button>
          <button
            ref={newProjBtnRef}
            type="button"
            className="project-btn-primary"
            onClick={() => setShowCreateModal(true)}
            disabled={!activeWorkspace}
            title={!activeWorkspace ? 'Activate a workspace first' : 'Create new project'}
            aria-label="Create new project"
          >
            + New Project
          </button>
        </div>
      </div>

      {/* Workspace Context Bar */}
      <div className="project-workspace-bar">
        <div className="project-ws-info">
          <span className="project-ws-label">Parent Workspace:</span>
          {activeWorkspace ? (
            <span className="project-ws-badge">
              <span aria-hidden="true">⧉</span>
              <strong>{activeWorkspace.name}</strong>
              <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>({activeWorkspace.id})</span>
            </span>
          ) : (
            <span style={{ color: 'var(--accent-amber)', fontFamily: 'var(--font-mono)' }}>
              No Active Workspace Selected
            </span>
          )}
        </div>
        {activeWorkspace && (
          <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
            Root: {activeWorkspace.rootPath || '(Unbound)'}
          </span>
        )}
      </div>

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
      <div className="project-content-split">
        <div className="project-list-column">
          <div className="project-list-header">
            <span>WORKSPACE PROJECTS ({projects.length})</span>
          </div>

          {!activeWorkspace ? (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center' }}>
              Please select and activate a workspace in Workspace Manager to view or create projects.
            </div>
          ) : isLoading && projects.length === 0 ? (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center' }}>
              Loading projects...
            </div>
          ) : projects.length === 0 ? (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: '11px', textAlign: 'center' }}>
              No projects in this workspace. Click &quot;+ New Project&quot; to add one.
            </div>
          ) : (
            <div role="listbox" aria-label="Projects list">
              {projects.map((proj) => {
                const isActive = proj.id === activeProjectId;
                const isSelected = proj.id === selectedId;
                return (
                  <div
                    key={proj.id}
                    role="option"
                    tabIndex={0}
                    aria-selected={isSelected}
                    aria-label={`${proj.name}, ${isActive ? 'Active' : proj.status}`}
                    className={`project-card ${isSelected ? 'selected' : ''} ${isActive ? 'is-active-proj' : ''}`}
                    onClick={() => setSelectedId(proj.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(proj.id);
                      }
                    }}
                  >
                    <div className="project-card-title-row">
                      <span className="project-card-name">{proj.name}</span>
                      <span className={`project-pill ${isActive ? 'project-pill-active' : 'project-pill-inactive'}`}>
                        {isActive ? 'ACTIVE' : proj.status}
                      </span>
                    </div>
                    <span className="project-card-root" title={proj.rootPath || 'No sub-path bound'}>
                      📁 {proj.rootPath ? proj.rootPath : '(Unbound Root)'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="project-detail-column">
          {selectedProj ? (
            <>
              <div className="project-detail-header">
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="project-detail-name">{selectedProj.name}</span>
                    <span
                      className={`project-pill ${
                        selectedProj.id === activeProjectId ? 'project-pill-active' : 'project-pill-inactive'
                      }`}
                    >
                      {selectedProj.id === activeProjectId ? 'ACTIVE PROJECT' : selectedProj.status}
                    </span>
                  </div>
                  <div className="project-detail-desc">
                    {selectedProj.description || 'No description provided.'}
                  </div>
                </div>

                <div className="project-detail-actions">
                  {selectedProj.id !== activeProjectId ? (
                    <button
                      type="button"
                      className="project-action-btn-activate"
                      onClick={() => handleActivate(selectedProj.id)}
                    >
                      ✓ Activate Project
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="project-action-btn-close"
                      onClick={() => handleClose(selectedProj.id)}
                    >
                      Close Active Project
                    </button>
                  )}
                  <button
                    type="button"
                    className="project-action-btn-delete"
                    onClick={() => setDeleteTarget({ id: selectedProj.id, name: selectedProj.name })}
                  >
                    Delete
                  </button>
                </div>
              </div>

              <div className="project-info-grid">
                <div className="project-info-card">
                  <span className="project-info-card-label">Project Identifier</span>
                  <span className="project-info-card-value">{selectedProj.id}</span>
                </div>

                <div className="project-info-card">
                  <span className="project-info-card-label">Parent Workspace</span>
                  <span className="project-info-card-value" style={{ color: 'var(--accent-cyan)' }}>
                    {activeWorkspace ? activeWorkspace.name : selectedProj.workspaceId}
                  </span>
                </div>

                <div className="project-info-card">
                  <span className="project-info-card-label">Logical Host Sub-Path</span>
                  <span className="project-info-card-value">
                    {selectedProj.rootPath || 'Not bound to specific path'}
                  </span>
                </div>

                <div className="project-info-card">
                  <span className="project-info-card-label">Timeline</span>
                  <span className="project-info-card-value" style={{ fontSize: '11px' }}>
                    Created: {new Date(selectedProj.createdAt).toLocaleDateString()}
                    {selectedProj.lastOpenedAt &&
                      ` • Opened: ${new Date(selectedProj.lastOpenedAt).toLocaleTimeString()}`}
                  </span>
                </div>
              </div>

              {selectedProj.metadata?.tags?.length > 0 && (
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '10px', color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}>
                    TAGS:
                  </span>
                  {selectedProj.metadata.tags.map((tag, idx) => (
                    <span
                      key={idx}
                      style={{
                        background: 'rgba(255, 255, 255, 0.05)',
                        border: '1px solid var(--border-subtle)',
                        borderRadius: '3px',
                        padding: '1px 6px',
                        fontSize: '10px',
                        fontFamily: 'var(--font-mono)',
                        color: 'var(--text-main)'
                      }}
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="project-security-banner">
                <span style={{ fontSize: '16px' }} aria-hidden="true">🛡</span>
                <div>
                  <strong style={{ color: 'var(--text-main)', display: 'block', marginBottom: '2px' }}>
                    Security Boundary Active (Module 6)
                  </strong>
                  A project represents a logical development unit inheriting host-agent bindings from its parent workspace.
                </div>
              </div>
            </>
          ) : (
            <div className="project-detail-empty">
              <span aria-hidden="true">◲</span>
              <span>Select a project from the list to view details or create a new project.</span>
            </div>
          )}
        </div>
      </div>

      {/* 3. Create Project Modal */}
      <ModalDialog
        open={showCreateModal}
        title="Create Sentinel Project"
        titleId="proj-create-modal-title"
        busy={isSubmitting}
        onClose={() => {
          setShowCreateModal(false);
          newProjBtnRef.current?.focus?.();
        }}
      >
        <form onSubmit={handleCreateSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <div className="project-form-group">
            <label className="project-form-label" htmlFor="proj-create-name">Project Name *</label>
            <input
              id="proj-create-name"
              ref={createNameInputRef}
              type="text"
              required
              autoFocus
              className="project-form-input"
              placeholder="e.g. Sentinel Core Subsystem"
              value={createForm.name}
              onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })}
            />
          </div>

          <div className="project-form-group">
            <label className="project-form-label" htmlFor="proj-create-root">Local Host Sub-Path (Optional)</label>
            <input
              id="proj-create-root"
              type="text"
              className="project-form-input"
              placeholder="e.g. D:\Projects\MyProject\frontend"
              value={createForm.rootPath}
              onChange={(e) => setCreateForm({ ...createForm, rootPath: e.target.value })}
            />
            <span style={{ fontSize: '9px', color: 'var(--text-muted)' }}>
              Logical sub-path on host. Traversal sequences (&apos;..&apos;) are prohibited.
            </span>
          </div>

          <div className="project-form-group">
            <label className="project-form-label" htmlFor="proj-create-desc">Description (Optional)</label>
            <input
              id="proj-create-desc"
              type="text"
              className="project-form-input"
              placeholder="Brief note about this project"
              value={createForm.description}
              onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })}
            />
          </div>

          <div className="project-form-group">
            <label className="project-form-label" htmlFor="proj-create-tags">Tags (comma-separated, optional)</label>
            <input
              id="proj-create-tags"
              type="text"
              className="project-form-input"
              placeholder="e.g. core, frontend, api"
              value={createForm.tags}
              onChange={(e) => setCreateForm({ ...createForm, tags: e.target.value })}
            />
          </div>

          <div className="project-modal-actions">
            <button
              type="button"
              className="project-btn-secondary"
              disabled={isSubmitting}
              onClick={() => setShowCreateModal(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="project-btn-primary"
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Creating...' : 'Create Project'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* 4. Delete Project Confirmation Modal */}
      <ModalDialog
        open={Boolean(deleteTarget)}
        title={`Delete Project "${deleteTarget?.name || ''}"?`}
        description="This removes the project metadata from the workspace. Local host files remain untouched."
        busy={isDeleting}
        onClose={() => setDeleteTarget(null)}
        maxWidth="400px"
      >
        <div className="project-modal-actions">
          <button
            type="button"
            className="project-btn-secondary"
            disabled={isDeleting}
            onClick={() => setDeleteTarget(null)}
          >
            Cancel
          </button>
          <button
            type="button"
            className="project-action-btn-delete"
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
