import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { eventBus, EventTypes } from '../../events/eventBus';
import { apiFetch, readJsonSafe, createLatestRequestGuard } from '../../auth/apiClient';
import { formatBytes } from '../../utils/formatters';
import './fileManager.css';

const API_BASE = '/api';
const DIRECTORY_PAGE_LIMIT = 100;

function getFileIcon(item) {
  if (item.type === 'directory') return '📁';
  const ext = item.extension || '';
  if (['.js', '.jsx', '.ts', '.tsx', '.mjs', '.py', '.rb', '.java', '.c', '.cpp', '.rs', '.go'].includes(ext)) {
    return '💻';
  }
  if (['.json', '.yml', '.yaml', '.toml', '.env', '.config', '.ini'].includes(ext)) {
    return '⚙️';
  }
  if (['.md', '.txt', '.log', '.doc'].includes(ext)) {
    return '📄';
  }
  if (['.html', '.css', '.scss', '.svg'].includes(ext)) {
    return '🌐';
  }
  return '📃';
}

export default function FileManager() {
  // Workspaces & Projects State
  const [workspaces, setWorkspaces] = useState([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState('');
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');

  // Agent Status
  const [agentConnected, setAgentConnected] = useState(true);

  // Navigation State
  const [currentSubPath, setCurrentSubPath] = useState('');
  const [history, setHistory] = useState(['']);
  const [historyIndex, setHistoryIndex] = useState(0);

  // Directory Content State
  const [directoryData, setDirectoryData] = useState({
    root: '',
    currentPath: '/',
    items: [],
    total: 0,
    truncated: false,
    offset: 0,
    limit: DIRECTORY_PAGE_LIMIT
  });
  const [directoryOffset, setDirectoryOffset] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [filterQuery, setFilterQuery] = useState('');

  // Selected File & Preview State
  const [selectedItem, setSelectedItem] = useState(null);
  const [filePreview, setFilePreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState(null);
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [wrapLines, setWrapLines] = useState(true);
  const [copiedFlag, setCopiedFlag] = useState(null);

  const copyText = useCallback(async (text, tag) => {
    if (!text) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedFlag(tag);
        setTimeout(() => setCopiedFlag(null), 2000);
      }
    } catch {
      // Ignore clipboard denials in non-HTTPS contexts
    }
  }, []);

  // Sort State
  const [sortField, setSortField] = useState('name');
  const [sortAsc, setSortAsc] = useState(true);

  const directoryGuardRef = useRef(createLatestRequestGuard());
  const previewGuardRef = useRef(createLatestRequestGuard());

  // Publish event on component mount
  useEffect(() => {
    eventBus.publish(EventTypes.FILE_MANAGER_OPENED, { app: 'file-manager' });
  }, []);

  // Fetch workspaces list on mount
  useEffect(() => {
    let cancelled = false;
    async function loadWorkspaces() {
      try {
        const res = await apiFetch(`${API_BASE}/workspaces`);
        const data = await readJsonSafe(res, 'Failed to load workspaces');
        if (cancelled) return;
        const list = data.workspaces || [];
        setWorkspaces(list);
        const activeWs = list.find((w) => w.isActive) || list[0];
        if (activeWs) {
          setSelectedWorkspaceId(activeWs.id);
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load workspaces:', err);
          setError(err.message || 'Failed to load workspaces from Gateway.');
        }
      }
    }
    loadWorkspaces();
    return () => {
      cancelled = true;
    };
  }, []);

  // Fetch projects when workspace changes
  useEffect(() => {
    if (!selectedWorkspaceId) {
      setProjects([]);
      setSelectedProjectId('');
      return;
    }

    let cancelled = false;
    async function loadProjects() {
      try {
        const res = await apiFetch(
          `${API_BASE}/projects?workspaceId=${encodeURIComponent(selectedWorkspaceId)}`
        );
        const data = await readJsonSafe(res, 'Failed to load projects');
        if (cancelled) return;

        const list = data.projects || [];
        setProjects(list);
        const activeProj = list.find((p) => p.isActive);
        setSelectedProjectId(activeProj ? activeProj.id : '');
      } catch (err) {
        if (!cancelled) {
          console.error('Failed to load projects:', err);
          setError(err.message || 'Failed to load projects from Gateway.');
        }
      }
    }
    loadProjects();

    return () => {
      cancelled = true;
    };
  }, [selectedWorkspaceId]);

  // Load directory items
  const loadDirectory = useCallback(
    async (subPath, offset = 0) => {
      if (!selectedWorkspaceId) return;

      const reqId = directoryGuardRef.current.next();
      previewGuardRef.current.invalidate();

      setLoading(true);
      setError(null);
      setSelectedItem(null);
      setFilePreview(null);
      setPreviewError(null);
      setPreviewLoading(false);

      let url = `${API_BASE}/files/list?workspaceId=${encodeURIComponent(selectedWorkspaceId)}&offset=${offset}&limit=${DIRECTORY_PAGE_LIMIT}`;
      if (selectedProjectId) {
        url += `&projectId=${encodeURIComponent(selectedProjectId)}`;
      }
      if (subPath) {
        url += `&subPath=${encodeURIComponent(subPath)}`;
      }

      try {
        const res = await apiFetch(url);
        if (!directoryGuardRef.current.isCurrent(reqId)) return;

        if (res.status === 409) {
          setAgentConnected(false);
        }

        const data = await readJsonSafe(res, 'Directory read failed');
        if (!directoryGuardRef.current.isCurrent(reqId)) return;

        setAgentConnected(true);
        setDirectoryData(data);
        eventBus.publish(EventTypes.DIRECTORY_NAVIGATED, {
          workspaceId: selectedWorkspaceId,
          projectId: selectedProjectId,
          path: data.currentPath
        });
      } catch (err) {
        if (!directoryGuardRef.current.isCurrent(reqId)) return;
        if (err.status === 403) {
          eventBus.publish(EventTypes.FILE_ACCESS_DENIED, { subPath, error: err.message });
        }
        setError(err.message || 'Failed to load directory contents.');
        setDirectoryData({
          root: '',
          currentPath: subPath || '/',
          items: [],
          total: 0,
          truncated: false,
          offset: 0,
          limit: DIRECTORY_PAGE_LIMIT
        });
      } finally {
        if (directoryGuardRef.current.isCurrent(reqId)) {
          setLoading(false);
        }
      }
    },
    [selectedWorkspaceId, selectedProjectId]
  );

  // Trigger directory load when scope, path, or page changes
  useEffect(() => {
    loadDirectory(currentSubPath, directoryOffset);
  }, [currentSubPath, directoryOffset, selectedWorkspaceId, selectedProjectId, loadDirectory]);

  // Navigation handlers
  const navigateTo = (newSubPath) => {
    const cleanPath = newSubPath.replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');
    if (cleanPath === currentSubPath) return;

    const nextHistory = history.slice(0, historyIndex + 1);
    nextHistory.push(cleanPath);
    setHistory(nextHistory);
    setHistoryIndex(nextHistory.length - 1);
    setDirectoryOffset(0);
    setCurrentSubPath(cleanPath);
  };

  const handleBack = () => {
    if (historyIndex > 0) {
      const newIdx = historyIndex - 1;
      setHistoryIndex(newIdx);
      setDirectoryOffset(0);
      setCurrentSubPath(history[newIdx]);
    }
  };

  const handleForward = () => {
    if (historyIndex < history.length - 1) {
      const newIdx = historyIndex + 1;
      setHistoryIndex(newIdx);
      setDirectoryOffset(0);
      setCurrentSubPath(history[newIdx]);
    }
  };

  const handleUp = () => {
    if (!currentSubPath) return;
    const parts = currentSubPath.split('/').filter(Boolean);
    parts.pop();
    navigateTo(parts.join('/'));
  };

  // Double click to open folder
  const handleItemDoubleClick = (item) => {
    if (item.type === 'directory') {
      const nextSub = currentSubPath ? `${currentSubPath}/${item.name}` : item.name;
      navigateTo(nextSub);
    }
  };

  // Single click to inspect / preview file
  const handleItemSelect = async (item) => {
    const reqId = previewGuardRef.current.next();
    setSelectedItem(item);
    setFilePreview(null);
    setPreviewError(null);

    if (item.type !== 'file') {
      setPreviewLoading(false);
      return;
    }

    setPreviewLoading(true);
    let url = `${API_BASE}/files/content?workspaceId=${encodeURIComponent(selectedWorkspaceId)}`;
    if (selectedProjectId) {
      url += `&projectId=${encodeURIComponent(selectedProjectId)}`;
    }
    const itemPath = currentSubPath ? `${currentSubPath}/${item.name}` : item.name;
    url += `&filePath=${encodeURIComponent(itemPath)}`;

    try {
      const res = await apiFetch(url);
      if (!previewGuardRef.current.isCurrent(reqId)) return;

      const data = await readJsonSafe(res, 'Preview failed');
      if (!previewGuardRef.current.isCurrent(reqId)) return;

      setFilePreview(data);
      eventBus.publish(EventTypes.FILE_PREVIEWED, {
        workspaceId: selectedWorkspaceId,
        projectId: selectedProjectId,
        name: data.name,
        size: data.size
      });
    } catch (err) {
      if (!previewGuardRef.current.isCurrent(reqId)) return;
      setPreviewError(err.message || 'Failed to load file preview.');
    } finally {
      if (previewGuardRef.current.isCurrent(reqId)) {
        setPreviewLoading(false);
      }
    }
  };

  // Sorting
  const handleSort = (field) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(true);
    }
  };

  // Filtered & sorted items
  const displayItems = useMemo(() => {
    let items = directoryData.items || [];
    if (filterQuery.trim()) {
      const q = filterQuery.toLowerCase();
      items = items.filter((i) => i.name.toLowerCase().includes(q));
    }

    return [...items].sort((a, b) => {
      // Folders always precede files
      if (a.type !== b.type) {
        return a.type === 'directory' ? -1 : 1;
      }
      let valA = a[sortField];
      let valB = b[sortField];

      if (valA === null || valA === undefined) valA = '';
      if (valB === null || valB === undefined) valB = '';

      if (typeof valA === 'string') {
        return sortAsc ? valA.localeCompare(valB) : valB.localeCompare(valA);
      }
      return sortAsc ? valA - valB : valB - valA;
    });
  }, [directoryData.items, filterQuery, sortField, sortAsc]);

  // Breadcrumbs calculation
  const breadcrumbSegments = useMemo(() => {
    const rootLabel = directoryData.root || 'Root';
    const segments = [{ label: rootLabel, path: '' }];
    if (!currentSubPath) return segments;

    const parts = currentSubPath.split('/').filter(Boolean);
    let accum = '';
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      segments.push({ label: part, path: accum });
    }
    return segments;
  }, [directoryData.root, currentSubPath]);

  return (
    <div className="file-manager-container">
      {/* Header Context Bar */}
      <div className="fm-header-bar">
        <div className="fm-context-group">
          <div className="fm-context-item">
            <span className="fm-context-label">Workspace:</span>
            <select
              className="fm-select"
              aria-label="Select workspace"
              value={selectedWorkspaceId}
              onChange={(e) => {
                setSelectedWorkspaceId(e.target.value);
                setSelectedProjectId('');
                setProjects([]);
                setDirectoryOffset(0);
                setCurrentSubPath('');
                setHistory(['']);
                setHistoryIndex(0);
              }}
            >
              {workspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </div>

          <div className="fm-context-item">
            <span className="fm-context-label">Project:</span>
            <select
              className="fm-select"
              aria-label="Select project"
              value={selectedProjectId}
              onChange={(e) => {
                setSelectedProjectId(e.target.value);
                setDirectoryOffset(0);
                setCurrentSubPath('');
                setHistory(['']);
                setHistoryIndex(0);
              }}
            >
              <option value="">(Workspace Root)</option>
              {projects.map((proj) => (
                <option key={proj.id} value={proj.id}>
                  {proj.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="fm-context-group">
          {agentConnected ? (
            <div className="fm-header-badge">
              <span>●</span> AGENT ONLINE
            </div>
          ) : (
            <div className="fm-header-badge fm-badge-offline">
              <span>●</span> AGENT OFFLINE
            </div>
          )}
        </div>
      </div>

      {/* Navigation Toolbar */}
      <div className="fm-nav-bar">
        <div className="fm-nav-buttons">
          <button
            type="button"
            className="fm-btn-icon"
            onClick={handleBack}
            disabled={historyIndex <= 0}
            title="Back"
            aria-label="Back"
          >
            ←
          </button>
          <button
            type="button"
            className="fm-btn-icon"
            onClick={handleForward}
            disabled={historyIndex >= history.length - 1}
            title="Forward"
            aria-label="Forward"
          >
            →
          </button>
          <button
            type="button"
            className="fm-btn-icon"
            onClick={handleUp}
            disabled={!currentSubPath}
            title="Up one level"
            aria-label="Up one level"
          >
            ↑
          </button>
          <button
            type="button"
            className="fm-btn-icon"
            onClick={() => loadDirectory(currentSubPath, directoryOffset)}
            title="Refresh"
            aria-label="Refresh directory"
          >
            ↻
          </button>
        </div>

        {/* Breadcrumb Path Bar */}
        <nav className="fm-breadcrumbs" aria-label="Breadcrumb path">
          {breadcrumbSegments.map((seg, idx) => (
            <React.Fragment key={seg.path || 'root'}>
              {idx > 0 && <span className="fm-crumb-sep" aria-hidden="true">/</span>}
              <button
                type="button"
                className={`fm-crumb ${idx === breadcrumbSegments.length - 1 ? 'fm-crumb-active' : ''}`}
                onClick={() => navigateTo(seg.path)}
                aria-current={idx === breadcrumbSegments.length - 1 ? 'page' : undefined}
              >
                {seg.label}
              </button>
            </React.Fragment>
          ))}
        </nav>

        {/* Search / Filter Input */}
        <div className="fm-search-wrap">
          <span className="fm-search-icon" aria-hidden="true">🔍</span>
          <input
            type="text"
            className="fm-search-input"
            placeholder="Search current folder..."
            aria-label="Search current folder"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Main Split: Tree / Quick Navigation & Directory View */}
      <div className="fm-main-split">
        {/* Quick Access Sidebar */}
        <div className="fm-sidebar" role="navigation" aria-label="Quick access locations">
          <div className="fm-sidebar-title">Locations</div>
          <div
            role="button"
            tabIndex={0}
            className={`fm-tree-node ${!currentSubPath ? 'active' : ''}`}
            onClick={() => navigateTo('')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigateTo('');
              }
            }}
          >
            <span className="fm-tree-icon" aria-hidden="true">⌂</span>
            <span>Root Directory</span>
          </div>

          {projects.length > 0 && (
            <>
              <div className="fm-sidebar-title" style={{ marginTop: '12px' }}>
                Projects
              </div>
              {projects.map((p) => (
                <div
                  key={p.id}
                  role="button"
                  tabIndex={0}
                  className={`fm-tree-node ${selectedProjectId === p.id ? 'active' : ''}`}
                  onClick={() => {
                    setSelectedProjectId(p.id);
                    setDirectoryOffset(0);
                    navigateTo('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelectedProjectId(p.id);
                      setDirectoryOffset(0);
                      navigateTo('');
                    }
                  }}
                >
                  <span className="fm-tree-icon" aria-hidden="true">◲</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {p.name}
                  </span>
                </div>
              ))}
            </>
          )}
        </div>

        {/* Content Table Area */}
        <div className="fm-content-area">
          {error && (
            <div className="fm-alert fm-alert-error">
              <span>⚠️</span>
              <span>{error}</span>
            </div>
          )}

          {!agentConnected && (
            <div className="fm-alert fm-alert-warning">
              <span>⚠️</span>
              <span>
                Local Sentinel Agent is disconnected. Filesystem operations require an active host agent.
              </span>
            </div>
          )}

          {loading ? (
            <div className="fm-loading-state">
              <span>⚡</span> Loading directory contents...
            </div>
          ) : displayItems.length === 0 ? (
            <div className="fm-empty-state">
              <span className="fm-empty-icon">📂</span>
              <span>This directory is empty</span>
            </div>
          ) : (
            <div className="fm-table-container">
              <table className="fm-table" aria-label="Directory contents">
                <thead>
                  <tr>
                    <th
                      role="button"
                      tabIndex={0}
                      aria-sort={sortField === 'name' ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                      onClick={() => handleSort('name')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSort('name');
                        }
                      }}
                    >
                      Name {sortField === 'name' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th
                      role="button"
                      tabIndex={0}
                      aria-sort={sortField === 'type' ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                      onClick={() => handleSort('type')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSort('type');
                        }
                      }}
                      style={{ width: '100px' }}
                    >
                      Type {sortField === 'type' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th
                      role="button"
                      tabIndex={0}
                      aria-sort={sortField === 'size' ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                      onClick={() => handleSort('size')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSort('size');
                        }
                      }}
                      style={{ width: '90px' }}
                    >
                      Size {sortField === 'size' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                    <th
                      role="button"
                      tabIndex={0}
                      aria-sort={sortField === 'modifiedAt' ? (sortAsc ? 'ascending' : 'descending') : 'none'}
                      onClick={() => handleSort('modifiedAt')}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSort('modifiedAt');
                        }
                      }}
                      style={{ width: '160px' }}
                    >
                      Modified {sortField === 'modifiedAt' ? (sortAsc ? '↑' : '↓') : ''}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {displayItems.map((item) => {
                    const isSelected = selectedItem?.name === item.name;
                    return (
                      <tr
                        key={item.name}
                        tabIndex={0}
                        aria-selected={isSelected}
                        aria-label={`${item.name}, ${item.type}`}
                        className={`fm-row ${isSelected ? 'selected' : ''}`}
                        onClick={() => handleItemSelect(item)}
                        onDoubleClick={() => handleItemDoubleClick(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (item.type === 'directory') {
                              handleItemDoubleClick(item);
                            } else {
                              handleItemSelect(item);
                            }
                          } else if (e.key === ' ') {
                            e.preventDefault();
                            handleItemSelect(item);
                          }
                        }}
                      >
                        <td>
                          <div className="fm-name-cell">
                            <span className="fm-item-icon">{getFileIcon(item)}</span>
                            <span>{item.name}</span>
                          </div>
                        </td>
                        <td>
                          <span style={{ textTransform: 'capitalize' }}>{item.type}</span>
                        </td>
                        <td className="fm-size-cell">{formatBytes(item.size, '—')}</td>
                        <td className="fm-date-cell">
                          {item.modifiedAt ? new Date(item.modifiedAt).toLocaleString() : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Bottom File Inspection & Preview Panel */}
          <div className={`fm-preview-panel ${previewExpanded ? 'fm-preview-expanded' : ''}`}>
            <div className="fm-preview-header">
              <div className="fm-preview-meta">
                <span className="fm-meta-tag">Selected:</span>
                <span className="fm-meta-val">{selectedItem ? selectedItem.name : 'None'}</span>
                {selectedItem && (
                  <>
                    <span className="fm-meta-tag">Size:</span>
                    <span className="fm-meta-val">{formatBytes(selectedItem.size, '—')}</span>
                    <span className="fm-meta-tag">Type:</span>
                    <span className="fm-meta-val">{selectedItem.type}</span>
                  </>
                )}
              </div>
              <div className="fm-preview-actions">
                <button
                  type="button"
                  className="fm-page-btn"
                  onClick={() => copyText(directoryData.currentPath || '/', 'path')}
                  title="Copy current sandboxed path"
                >
                  {copiedFlag === 'path' ? '✓ Path Copied' : 'Copy Path'}
                </button>
                {filePreview?.content ? (
                  <>
                    <button
                      type="button"
                      className="fm-page-btn"
                      onClick={() => copyText(filePreview.content, 'content')}
                      title="Copy file preview text"
                    >
                      {copiedFlag === 'content' ? '✓ Copied' : 'Copy Content'}
                    </button>
                    <button
                      type="button"
                      className="fm-page-btn"
                      onClick={() => setWrapLines((v) => !v)}
                      aria-pressed={wrapLines}
                    >
                      {wrapLines ? 'Wrap: On' : 'Wrap: Off'}
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  className="fm-page-btn"
                  onClick={() => setPreviewExpanded((v) => !v)}
                  aria-pressed={previewExpanded}
                >
                  {previewExpanded ? '▾ Compact' : '▴ Expand'}
                </button>
              </div>
            </div>

            <div className="fm-preview-body">
              {previewLoading ? (
                <div className="fm-preview-placeholder">Loading file content...</div>
              ) : previewError ? (
                <div className="fm-alert fm-alert-warning" style={{ margin: 0 }}>
                  <span>ℹ️</span>
                  <span>{previewError}</span>
                </div>
              ) : filePreview ? (
                <pre className={`fm-code-preview ${wrapLines ? '' : 'fm-code-nowrap'}`}>{filePreview.content}</pre>
              ) : (
                <div className="fm-preview-placeholder">
                  Select a text or code file to inspect its content preview (up to 2 MB)
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer Status Bar */}
      <div className="fm-statusbar">
        <div className="fm-status-left">
          {directoryData.truncated || (directoryData.offset || 0) > 0 ? (
            <>
              <span>
                Showing {directoryData.items?.length ? (directoryData.offset || 0) + 1 : 0}–
                {(directoryData.offset || 0) + (directoryData.items?.length || 0)} of{' '}
                {directoryData.total ?? directoryData.items?.length ?? 0} items
              </span>
              {filterQuery && <span> ({displayItems.length} shown after filter)</span>}
              <span className="fm-pagination-controls">
                <button
                  type="button"
                  className="fm-page-btn"
                  aria-label="Previous page"
                  disabled={loading || directoryOffset <= 0}
                  onClick={() => setDirectoryOffset(Math.max(0, directoryOffset - (directoryData.limit || DIRECTORY_PAGE_LIMIT)))}
                >
                  ← Prev
                </button>
                <button
                  type="button"
                  className="fm-page-btn"
                  aria-label="Next page"
                  disabled={loading || !directoryData.truncated}
                  onClick={() => setDirectoryOffset(directoryOffset + (directoryData.limit || DIRECTORY_PAGE_LIMIT))}
                >
                  Next →
                </button>
              </span>
            </>
          ) : (
            <>
              <span>{displayItems.length} items</span>
              {filterQuery && <span> (filtered from {directoryData.items?.length || 0})</span>}
            </>
          )}
        </div>
        <div>
          <span>Sandboxed Path: {directoryData.currentPath || '/'}</span>
        </div>
      </div>
    </div>
  );
}

