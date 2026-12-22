/**
 * KS Sentinel 2.0 — Unified Activity Center Application
 * Module 15: Activity Center
 *
 * Displays persisted chronological activity across all 7 domains:
 * system, Git, workspace, AI, security, machine, agent.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { eventBus } from '../../events/eventBus';
import {
  AppHeader,
  StatusBadge,
  AlertBanner,
  LoadingState,
  EmptyState
} from '../../ui';
import './activityCenter.css';

export const ACTIVITY_TABS = [
  { id: 'all', label: 'All' },
  { id: 'system', label: 'System' },
  { id: 'git', label: 'Git' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'ai', label: 'AI' },
  { id: 'security', label: 'Security' },
  { id: 'machine', label: 'Machine' },
  { id: 'agent', label: 'Agent' }
];

const PAGE_SIZE = 30;

function severityToBadgeTone(severity) {
  if (severity === 'success') return 'ok';
  if (severity === 'warn') return 'warn';
  if (severity === 'danger') return 'danger';
  return 'info';
}

function categoryToBadgeTone(category) {
  if (category === 'security') return 'warn';
  if (category === 'ai') return 'purple';
  if (category === 'git') return 'ok';
  return 'info';
}

function formatTimestamp(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function ActivityCenter() {
  const [category, setCategory] = useState('all');
  const [outcome, setOutcome] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState({ all: 0 });
  const [total, setTotal] = useState(0);
  const [filteredTotal, setFilteredTotal] = useState(0);
  const [truncated, setTruncated] = useState(false);
  const [selectedItem, setSelectedItem] = useState(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const requestCounterRef = useRef(0);

  const loadActivity = useCallback(async (opts = {}) => {
    const targetCategory = opts.category ?? category;
    const targetOutcome = opts.outcome ?? outcome;
    const targetSearch = opts.search ?? activeSearch;
    const targetOffset = opts.offset ?? offset;

    const reqId = ++requestCounterRef.current;
    setLoading(true);
    setError(null);

    try {
      const qs = new URLSearchParams();
      if (targetCategory && targetCategory !== 'all') qs.set('category', targetCategory);
      if (targetOutcome && targetOutcome !== 'all') qs.set('outcome', targetOutcome);
      if (targetSearch) qs.set('search', targetSearch);
      qs.set('offset', String(targetOffset));
      qs.set('limit', String(PAGE_SIZE));

      const res = await apiFetch(`/api/activity?${qs.toString()}`);
      const payload = await readJsonSafe(res, 'Failed to load activity timeline');
      if (requestCounterRef.current !== reqId) return;

      const nextItems = Array.isArray(payload?.items) ? payload.items : [];
      setItems(nextItems);
      setCounts(payload?.counts && typeof payload.counts === 'object' ? payload.counts : { all: nextItems.length });
      setTotal(Number(payload?.total) || 0);
      setFilteredTotal(Number(payload?.filteredTotal) ?? nextItems.length);
      setTruncated(Boolean(payload?.truncated));
      setLastRefreshed(new Date().toLocaleTimeString());

      setSelectedItem((prev) => {
        if (nextItems.length === 0) return null;
        if (prev) {
          const match = nextItems.find((it) => it.id === prev.id);
          if (match) return match;
        }
        return nextItems[0];
      });
    } catch (err) {
      if (requestCounterRef.current !== reqId) return;
      setError(err?.message || 'Unable to load unified activity timeline.');
    } finally {
      if (requestCounterRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [category, outcome, activeSearch, offset]);

  useEffect(() => {
    loadActivity();
  }, [loadActivity]);

  useEffect(() => {
    if (!autoRefresh) return undefined;
    const unsubscribe = eventBus.subscribe('*', (ev) => {
      // Refresh timeline on domain/security shell events when tab is active
      if (
        ev?.type &&
        !ev.type.startsWith('WINDOW_') &&
        (typeof document === 'undefined' || !document.hidden)
      ) {
        loadActivity();
      }
    });
    return unsubscribe;
  }, [autoRefresh, loadActivity]);

  const handleCategoryChange = (nextCategory) => {
    setCategory(nextCategory);
    setOffset(0);
  };

  const handleOutcomeChange = (nextOutcome) => {
    setOutcome(nextOutcome);
    setOffset(0);
  };

  const handleSearchSubmit = (e) => {
    e.preventDefault();
    setOffset(0);
    setActiveSearch(searchInput.trim());
  };

  const handleClearSearch = () => {
    setSearchInput('');
    setActiveSearch('');
    setOffset(0);
  };

  return (
    <div className="ac-container">
      <AppHeader
        title="ACTIVITY CENTER"
        subtitle={`Unified Security, System, Git, Workspace & AI Timeline • ${total} Events Indexed`}
        actions={(
          <>
            {lastRefreshed ? (
              <span className="ac-item-meta" style={{ fontSize: '10px' }}>
                {lastRefreshed}
              </span>
            ) : null}
            <button
              type="button"
              className={`ui-btn ${autoRefresh ? 'ui-btn-primary' : ''}`}
              aria-pressed={autoRefresh}
              onClick={() => setAutoRefresh((v) => !v)}
            >
              {autoRefresh ? '● Live Sync On' : '○ Live Sync Off'}
            </button>
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={loading}
              onClick={() => loadActivity()}
            >
              {loading ? 'Loading...' : '↻ Refresh'}
            </button>
          </>
        )}
      />

      <div className="ac-tabs" role="tablist" aria-label="Activity Categories">
        {ACTIVITY_TABS.map((tab) => {
          const active = category === tab.id;
          const count = Number(counts?.[tab.id] ?? 0);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`ac-tab-btn ${active ? 'active' : ''}`}
              onClick={() => handleCategoryChange(tab.id)}
            >
              <span>{tab.label}</span>
              <span className="ac-tab-count">{count}</span>
            </button>
          );
        })}
      </div>

      <form className="ac-toolbar" onSubmit={handleSearchSubmit}>
        <select
          className="ac-select"
          aria-label="Filter by Outcome"
          value={outcome}
          onChange={(e) => handleOutcomeChange(e.target.value)}
        >
          <option value="all">All Outcomes</option>
          <option value="success">Success</option>
          <option value="denied">Denied</option>
          <option value="error">Error</option>
        </select>

        <input
          type="text"
          className="ac-search-input"
          aria-label="Search activity timeline"
          placeholder="Search events, actors, targets..."
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
        />
        <button type="submit" className="ui-btn ui-btn-primary">Search</button>
        {activeSearch ? (
          <button type="button" className="ui-btn" onClick={handleClearSearch}>Clear</button>
        ) : null}
      </form>

      {error ? (
        <AlertBanner tone="error" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      ) : null}

      <div className="ac-split">
        <div className="ac-panel" role="tabpanel" aria-label="Activity Timeline Events">
          <div className="ac-panel-heading">Timeline Feed ({filteredTotal})</div>

          {loading && items.length === 0 ? (
            <LoadingState label="Loading persisted timeline events..." />
          ) : items.length === 0 ? (
            <EmptyState
              title="No matching activity"
              description={activeSearch || category !== 'all' || outcome !== 'all'
                ? 'Adjust category, outcome, or search filters to view recorded events.'
                : 'No persisted Gateway activity events recorded yet.'}
            />
          ) : (
            <div className="ac-list">
              {items.map((entry) => {
                const isSelected = selectedItem?.id === entry.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`ac-item ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedItem(entry)}
                  >
                    <div className="ac-item-top">
                      <span className="ac-item-title">{entry.title}</span>
                      <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                        <StatusBadge tone={categoryToBadgeTone(entry.category)}>
                          {entry.category.toUpperCase()}
                        </StatusBadge>
                        <StatusBadge tone={severityToBadgeTone(entry.severity)}>
                          {entry.outcome.toUpperCase()}
                        </StatusBadge>
                      </div>
                    </div>
                    <div className="ac-item-meta">
                      <span>{formatTimestamp(entry.timestamp)}</span>
                      {entry.actor ? <span>Actor: {entry.actor}</span> : null}
                      {entry.target ? <span>Target: {entry.target}</span> : null}
                      {entry.status ? <span>HTTP {entry.status}</span> : null}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="ac-panel" aria-label="Activity Event Details">
          <div className="ac-panel-heading">Event Inspector</div>
          {!selectedItem ? (
            <EmptyState title="Select an event" description="Choose a timeline item to inspect sanitized audit metadata." />
          ) : (
            <>
              <div className="ac-item-title">{selectedItem.title}</div>
              <div className="ac-detail-grid">
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Event Type</div>
                  <div className="ac-detail-value">{selectedItem.event}</div>
                </div>
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Category</div>
                  <div className="ac-detail-value">{selectedItem.category}</div>
                </div>
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Actor / Role</div>
                  <div className="ac-detail-value">{selectedItem.actor || 'system'} ({selectedItem.role})</div>
                </div>
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Outcome / Status</div>
                  <div className="ac-detail-value">
                    {selectedItem.outcome}{selectedItem.status ? ` (${selectedItem.status})` : ''}
                  </div>
                </div>
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Target</div>
                  <div className="ac-detail-value">{selectedItem.target || '—'}</div>
                </div>
                <div className="ac-detail-box">
                  <div className="ac-panel-heading">Timestamp</div>
                  <div className="ac-detail-value">{selectedItem.timestamp}</div>
                </div>
              </div>

              {selectedItem.detail ? (
                <>
                  <div className="ac-panel-heading">Sanitized Details</div>
                  <pre className="ac-pre">{JSON.stringify(selectedItem.detail, null, 2)}</pre>
                </>
              ) : null}
            </>
          )}
        </div>
      </div>

      <div className="ac-pagination">
        <span>
          {items.length > 0
            ? `Showing ${offset + 1}–${offset + items.length} of ${filteredTotal} (Total ${total})`
            : `Showing 0 of ${filteredTotal} (Total ${total})`}
        </span>
        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            className="ui-btn"
            disabled={offset <= 0 || loading}
            onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
          >
            ← Prev
          </button>
          <button
            type="button"
            className="ui-btn"
            disabled={!truncated || loading}
            onClick={() => setOffset(offset + PAGE_SIZE)}
          >
            Next →
          </button>
        </div>
      </div>
    </div>
  );
}
