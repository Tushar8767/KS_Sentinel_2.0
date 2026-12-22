/**
 * KS Sentinel 2.0 — System Center Application
 * Module 14: System Center
 *
 * Eight structured read-only host telemetry tabs collected exclusively through
 * the Local Sentinel Agent via Gateway `/api/system/*`:
 * Overview, CPU, Memory, Storage, Network, Processes, Applications, Services.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch, readJsonSafe } from '../../auth/apiClient';
import { telemetryStore } from '../../services/telemetryStore';
import { formatBytes, formatUptime } from '../../utils/formatters';
import {
  AppHeader,
  StatusBadge,
  AlertBanner,
  LoadingState,
  EmptyState
} from '../../ui';
import './systemCenter.css';

export const SYSTEM_SECTIONS = [
  { id: 'overview', label: 'Overview', icon: '◎' },
  { id: 'cpu', label: 'CPU', icon: '▣' },
  { id: 'memory', label: 'Memory', icon: '▦' },
  { id: 'storage', label: 'Storage', icon: '▤' },
  { id: 'network', label: 'Network', icon: '▥' },
  { id: 'processes', label: 'Processes', icon: '⚙' },
  { id: 'applications', label: 'Applications', icon: '◫' },
  { id: 'services', label: 'Services', icon: '⛨' }
];

const PAGINATED_SECTIONS = new Set(['processes', 'applications', 'services']);
const PAGE_SIZE = 50;

function meterToneClass(percent) {
  const num = Number(percent) || 0;
  if (num >= 90) return 'danger';
  if (num >= 75) return 'warn';
  return '';
}

function stateBadgeTone(rawState) {
  const s = String(rawState || '').toLowerCase();
  if (s === 'running' || s === 'connected') return 'ok';
  if (s === 'stopped' || s === 'not responding' || s === 'offline') return 'danger';
  return 'warn';
}

export default function SystemCenter() {
  const [section, setSection] = useState('overview');
  const [machines, setMachines] = useState([]);
  const [selectedAgentId, setSelectedAgentId] = useState(() => telemetryStore.getAgentId() || '');

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [lastRefreshed, setLastRefreshed] = useState(null);

  const [searchInput, setSearchInput] = useState('');
  const [activeSearch, setActiveSearch] = useState('');
  const [offset, setOffset] = useState(0);

  const requestCounterRef = useRef(0);

  useEffect(() => {
    let cancelled = false;
    apiFetch('/api/machines')
      .then((res) => readJsonSafe(res, 'Failed to fetch machines'))
      .then((payload) => {
        if (cancelled) return;
        const list = Array.isArray(payload?.machines) ? payload.machines : [];
        setMachines(list);
        if (!selectedAgentId && list.length > 0) {
          const online = list.find((m) => m.connected) || list[0];
          setSelectedAgentId(online.agentId);
        }
      })
      .catch(() => {
        // Agent list is optional for single-agent compatibility
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadSectionData = useCallback(async (targetSection = section, targetOffset = offset, targetSearch = activeSearch) => {
    const reqId = ++requestCounterRef.current;
    setLoading(true);
    setError(null);

    try {
      const qs = new URLSearchParams();
      if (selectedAgentId) qs.set('agentId', selectedAgentId);
      if (PAGINATED_SECTIONS.has(targetSection)) {
        qs.set('offset', String(targetOffset));
        qs.set('limit', String(PAGE_SIZE));
        if (targetSearch) qs.set('search', targetSearch);
      }

      const queryStr = qs.toString();
      const url = `/api/system/${targetSection}${queryStr ? `?${queryStr}` : ''}`;
      const res = await apiFetch(url);
      const payload = await readJsonSafe(res, `Failed to load ${targetSection} telemetry`);
      if (requestCounterRef.current !== reqId) return;

      setData(payload);
      setLastRefreshed(new Date().toLocaleTimeString());
    } catch (err) {
      if (requestCounterRef.current !== reqId) return;
      setData(null);
      setError(err?.message || `Unable to retrieve ${targetSection} telemetry.`);
    } finally {
      if (requestCounterRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [section, selectedAgentId, offset, activeSearch]);

  useEffect(() => {
    loadSectionData(section, offset, activeSearch);
  }, [loadSectionData, section, offset, activeSearch]);

  const handleTabChange = (nextId) => {
    setSection(nextId);
    setSearchInput('');
    setActiveSearch('');
    setOffset(0);
    setData(null);
  };

  const handleMachineChange = (nextId) => {
    setSelectedAgentId(nextId);
    telemetryStore.setAgentId(nextId || null);
    setOffset(0);
    setData(null);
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

  const renderOverview = () => {
    const machine = data?.machine;
    const cpu = data?.cpu;
    const memory = data?.memory;
    const storage = data?.storage;
    const net = Array.isArray(data?.network) && data.network.length > 0 ? data.network[0] : null;
    const agent = data?.agent;

    return (
      <>
        <div className="sc-kpi-grid">
          <div className="sc-card">
            <span className="sc-card-label">CPU Load</span>
            <span className="sc-card-value">
              {cpu?.usagePercent !== undefined ? `${cpu.usagePercent}%` : '—'}
            </span>
            <div className="sc-meter-track">
              <div className={`sc-meter-fill ${meterToneClass(cpu?.usagePercent)}`} style={{ width: `${Math.min(100, cpu?.usagePercent || 0)}%` }} />
            </div>
            <span className="sc-card-sub">{cpu?.cores || 0} Cores • {cpu?.model || 'Unknown'}</span>
          </div>

          <div className="sc-card">
            <span className="sc-card-label">Memory Usage</span>
            <span className="sc-card-value">{memory ? `${memory.usagePercent}%` : '—'}</span>
            <div className="sc-meter-track">
              <div className={`sc-meter-fill ${meterToneClass(memory?.usagePercent)}`} style={{ width: `${Math.min(100, memory?.usagePercent || 0)}%` }} />
            </div>
            <span className="sc-card-sub">
              {memory ? `${formatBytes(memory.usedBytes)} / ${formatBytes(memory.totalBytes)}` : 'Unavailable'}
            </span>
          </div>

          <div className="sc-card">
            <span className="sc-card-label">Primary Storage</span>
            <span className="sc-card-value">
              {storage ? `${formatBytes(storage.freeBytes)} Free` : 'Unavailable'}
            </span>
            {storage ? (
              <div className="sc-meter-track">
                <div className={`sc-meter-fill ${meterToneClass(storage.usagePercent)}`} style={{ width: `${Math.min(100, storage.usagePercent || 0)}%` }} />
              </div>
            ) : null}
            <span className="sc-card-sub">
              {storage ? `${storage.mount} • ${storage.usagePercent}% of ${formatBytes(storage.totalBytes)}` : 'No volume metrics'}
            </span>
          </div>

          <div className="sc-card">
            <span className="sc-card-label">Primary Network</span>
            <span className="sc-card-value">{net ? net.address : 'Local Only'}</span>
            <span className="sc-card-sub">{net ? `${net.name} (${net.family})` : 'No external interface'}</span>
          </div>
        </div>

        <div className="sc-card">
          <span className="sc-card-label">Host Identity & Uptime</span>
          <div className="sc-kpi-grid">
            <div>
              <div className="sc-card-label">Hostname</div>
              <div className="sc-card-sub">{machine?.hostname || 'Unknown'}</div>
            </div>
            <div>
              <div className="sc-card-label">Operating System</div>
              <div className="sc-card-sub">{machine?.osVersion || machine?.osRelease || machine?.platform || 'Unknown'} ({machine?.architecture || '—'})</div>
            </div>
            <div>
              <div className="sc-card-label">Uptime</div>
              <div className="sc-card-sub">{machine ? formatUptime(machine.uptimeSeconds) : '—'}</div>
            </div>
            <div>
              <div className="sc-card-label">Agent</div>
              <div className="sc-card-sub">{agent ? `${agent.agentId} v${agent.agentVersion}` : 'Unknown'}</div>
            </div>
          </div>
        </div>
      </>
    );
  };

  const renderCpu = () => {
    const perCore = Array.isArray(data?.perCore) ? data.perCore : [];
    return (
      <>
        <div className="sc-kpi-grid">
          <div className="sc-card">
            <span className="sc-card-label">Overall Utilization</span>
            <span className="sc-card-value">{data?.usagePercent ?? 0}%</span>
            <div className="sc-meter-track">
              <div className={`sc-meter-fill ${meterToneClass(data?.usagePercent)}`} style={{ width: `${Math.min(100, data?.usagePercent || 0)}%` }} />
            </div>
            <span className="sc-card-sub">{data?.model || 'Unknown Processor'}</span>
          </div>
          <div className="sc-card">
            <span className="sc-card-label">Logical Cores</span>
            <span className="sc-card-value">{data?.coresCount ?? 0}</span>
            <span className="sc-card-sub">Clock: {data?.speedMHz ? `${data.speedMHz} MHz` : '—'} • Arch: {data?.architecture || '—'}</span>
          </div>
        </div>

        <div className="sc-card">
          <span className="sc-card-label">Per-Core Utilization ({perCore.length} Cores)</span>
          {perCore.length === 0 ? (
            <EmptyState title="No core telemetry available" />
          ) : (
            <div className="sc-core-grid">
              {perCore.map((core) => (
                <div key={core.core} className="sc-card">
                  <div className="sc-controls-row">
                    <span className="sc-card-label">Core {core.core}</span>
                    <span className="sc-card-sub">{core.usagePercent}%</span>
                  </div>
                  <div className="sc-meter-track">
                    <div className={`sc-meter-fill ${meterToneClass(core.usagePercent)}`} style={{ width: `${Math.min(100, core.usagePercent || 0)}%` }} />
                  </div>
                  <span className="sc-card-sub">{core.speedMHz} MHz</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </>
    );
  };

  const renderMemory = () => (
    <div className="sc-kpi-grid">
      <div className="sc-card">
        <span className="sc-card-label">Total Physical Memory</span>
        <span className="sc-card-value">{formatBytes(data?.totalBytes)}</span>
        <span className="sc-card-sub">Installed RAM capacity</span>
      </div>
      <div className="sc-card">
        <span className="sc-card-label">Used Memory</span>
        <span className="sc-card-value">{formatBytes(data?.usedBytes)} ({data?.usagePercent ?? 0}%)</span>
        <div className="sc-meter-track">
          <div className={`sc-meter-fill ${meterToneClass(data?.usagePercent)}`} style={{ width: `${Math.min(100, data?.usagePercent || 0)}%` }} />
        </div>
      </div>
      <div className="sc-card">
        <span className="sc-card-label">Free Memory</span>
        <span className="sc-card-value">{formatBytes(data?.freeBytes)}</span>
        <span className="sc-card-sub">Available system memory</span>
      </div>
      {data?.agentRssBytes !== null && data?.agentRssBytes !== undefined ? (
        <div className="sc-card">
          <span className="sc-card-label">Agent RSS Footprint</span>
          <span className="sc-card-value">{formatBytes(data.agentRssBytes)}</span>
          <span className="sc-card-sub">Local Sentinel Agent memory usage</span>
        </div>
      ) : null}
    </div>
  );

  const renderStorage = () => {
    const drives = Array.isArray(data?.drives) ? data.drives : [];
    if (drives.length === 0) {
      return <EmptyState title="No Storage Volumes Found" description="No mounted volumes reported by the Local Sentinel Agent." />;
    }
    return (
      <div className="sc-kpi-grid">
        {drives.map((drive) => (
          <div key={drive.mount} className="sc-card">
            <div className="sc-controls-row">
              <span className="sc-card-value">{drive.mount}</span>
              <StatusBadge tone={drive.usagePercent >= 90 ? 'danger' : drive.usagePercent >= 75 ? 'warn' : 'info'}>
                {drive.usagePercent}% Used
              </StatusBadge>
            </div>
            <div className="sc-meter-track">
              <div className={`sc-meter-fill ${meterToneClass(drive.usagePercent)}`} style={{ width: `${Math.min(100, drive.usagePercent || 0)}%` }} />
            </div>
            <div className="sc-card-sub">
              {drive.label ? `${drive.label} • ` : ''}{drive.fileSystem || 'Unknown FS'} • {drive.driveType}
            </div>
            <div className="sc-card-sub">
              Free: {formatBytes(drive.freeBytes)} / Total: {formatBytes(drive.totalBytes)}
            </div>
          </div>
        ))}
      </div>
    );
  };

  const renderNetwork = () => {
    const adapters = Array.isArray(data?.adapters) ? data.adapters : [];
    if (adapters.length === 0) {
      return <EmptyState title="No Network Adapters" description="No network interfaces reported." />;
    }
    return (
      <div className="sc-kpi-grid">
        {adapters.map((adapter) => (
          <div key={adapter.name} className="sc-card">
            <div className="sc-controls-row">
              <span className="sc-card-value">{adapter.name}</span>
              <StatusBadge tone={adapter.internal ? 'muted' : 'ok'}>
                {adapter.internal ? 'INTERNAL' : 'EXTERNAL'}
              </StatusBadge>
            </div>
            {(adapter.addresses || []).map((addr, idx) => (
              <div key={`${addr.family}-${addr.address}-${idx}`} className="sc-card-sub">
                <strong>{addr.family}:</strong> {addr.cidr || addr.address}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  };

  const renderPaginatedTable = () => {
    const items = Array.isArray(data?.items) ? data.items : [];
    const total = Number(data?.total) || 0;
    const filteredTotal = Number(data?.filteredTotal) ?? total;
    const curOffset = Number(data?.offset) || 0;
    const curLimit = Number(data?.limit) || PAGE_SIZE;

    if (items.length === 0) {
      return (
        <EmptyState
          title={`No ${section} matched`}
          description={activeSearch ? `No entries matched "${activeSearch}".` : `No ${section} reported by host agent.`}
        />
      );
    }

    return (
      <>
        <div className="sc-table-wrap">
          <table className="sc-table">
            <thead>
              {section === 'processes' ? (
                <tr>
                  <th>PID</th>
                  <th>Process</th>
                  <th>Memory</th>
                  <th>CPU (s)</th>
                  <th>State</th>
                </tr>
              ) : section === 'applications' ? (
                <tr>
                  <th>Application</th>
                  <th>Version</th>
                  <th>Publisher</th>
                  <th>Install Date</th>
                </tr>
              ) : (
                <tr>
                  <th>Service Name</th>
                  <th>Display Name</th>
                  <th>State</th>
                  <th>Start Type</th>
                </tr>
              )}
            </thead>
            <tbody>
              {section === 'processes' && items.map((proc) => (
                <tr key={`${proc.pid}-${proc.name}`}>
                  <td>{proc.pid}</td>
                  <td>{proc.name}</td>
                  <td>{formatBytes(proc.memoryBytes)}</td>
                  <td>{proc.cpuSeconds}</td>
                  <td><StatusBadge tone={stateBadgeTone(proc.state)}>{proc.state}</StatusBadge></td>
                </tr>
              ))}
              {section === 'applications' && items.map((app, i) => (
                <tr key={`${app.name}-${app.version || i}`}>
                  <td>{app.name}</td>
                  <td>{app.version || '—'}</td>
                  <td>{app.publisher || '—'}</td>
                  <td>{app.installDate || '—'}</td>
                </tr>
              ))}
              {section === 'services' && items.map((svc) => (
                <tr key={svc.name}>
                  <td>{svc.name}</td>
                  <td>{svc.displayName || svc.name}</td>
                  <td><StatusBadge tone={stateBadgeTone(svc.state)}>{svc.state}</StatusBadge></td>
                  <td>{svc.startType}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="sc-pagination">
          <span>
            Showing {curOffset + 1}–{curOffset + items.length} of {filteredTotal}
            {activeSearch ? ` (filtered from ${total})` : ''}
          </span>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              type="button"
              className="ui-btn"
              disabled={curOffset <= 0 || loading}
              onClick={() => setOffset(Math.max(0, curOffset - curLimit))}
            >
              ← Prev
            </button>
            <button
              type="button"
              className="ui-btn"
              disabled={!data?.truncated || loading}
              onClick={() => setOffset(curOffset + curLimit)}
            >
              Next →
            </button>
          </div>
        </div>
      </>
    );
  };

  const renderActiveSection = () => {
    if (loading && !data) {
      return <LoadingState label={`Collecting ${section} telemetry from agent...`} />;
    }
    if (!data) {
      return (
        <EmptyState
          title="Host Telemetry Unavailable"
          description="Connect a Local Sentinel Agent to inspect live system telemetry."
          action={(
            <button type="button" className="ui-btn ui-btn-primary" onClick={() => loadSectionData()}>
              Retry Connection
            </button>
          )}
        />
      );
    }

    switch (section) {
      case 'overview':
        return renderOverview();
      case 'cpu':
        return renderCpu();
      case 'memory':
        return renderMemory();
      case 'storage':
        return renderStorage();
      case 'network':
        return renderNetwork();
      case 'processes':
      case 'applications':
      case 'services':
        return renderPaginatedTable();
      default:
        return null;
    }
  };

  return (
    <div className="sc-container">
      <AppHeader
        title="SYSTEM CENTER"
        subtitle={
          selectedAgentId
            ? `Host Diagnostics & Inventory • Agent: ${selectedAgentId}`
            : 'Read-only Host Diagnostics & Inventory via Local Sentinel Agent'
        }
        actions={(
          <>
            {lastRefreshed ? (
              <span className="sc-card-sub" style={{ fontFamily: 'var(--font-mono)' }}>
                {lastRefreshed}
              </span>
            ) : null}
            {machines.length > 0 ? (
              <select
                className="sc-select"
                aria-label="Target Machine"
                value={selectedAgentId}
                onChange={(e) => handleMachineChange(e.target.value)}
              >
                <option value="">Auto (Active Agent)</option>
                {machines.map((m) => (
                  <option key={m.agentId} value={m.agentId}>
                    {m.agentName || m.agentId} ({m.state})
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={loading}
              onClick={() => loadSectionData()}
            >
              {loading ? 'Loading...' : '↻ Refresh'}
            </button>
          </>
        )}
      />

      <div className="sc-controls-row">
        <div className="sc-tabs" role="tablist" aria-label="System Center Sections">
          {SYSTEM_SECTIONS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`sc-tab-btn ${active ? 'active' : ''}`}
                onClick={() => handleTabChange(item.id)}
              >
                <span aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {PAGINATED_SECTIONS.has(section) ? (
        <form className="sc-toolbar" onSubmit={handleSearchSubmit}>
          <input
            type="text"
            className="sc-search-input"
            aria-label={`Filter ${section}`}
            placeholder={`Filter ${section}...`}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
          <button type="submit" className="ui-btn ui-btn-primary">Search</button>
          {activeSearch ? (
            <button type="button" className="ui-btn" onClick={handleClearSearch}>Clear</button>
          ) : null}
        </form>
      ) : null}

      {error ? (
        <AlertBanner tone="error" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      ) : null}

      <div className="sc-body" role="tabpanel" aria-label={`${section} telemetry`}>
        {renderActiveSection()}
      </div>
    </div>
  );
}
