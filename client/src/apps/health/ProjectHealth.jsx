/**
 * KS Sentinel 2.0 — Project Health Center Application
 * Module 16: Project Health
 *
 * Displays 6 diagnostic dimensions for the selected Sentinel Project:
 * Git, Dependencies, Build, Tests, Environment, Security,
 * plus policy-gated AI / deterministic warning explanation.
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
import './projectHealth.css';

export const HEALTH_DIMENSIONS = [
  { id: 'git', label: 'Git' },
  { id: 'dependencies', label: 'Dependencies' },
  { id: 'build', label: 'Build' },
  { id: 'tests', label: 'Tests' },
  { id: 'environment', label: 'Environment' },
  { id: 'security', label: 'Security' }
];

function statusSymbol(status) {
  if (status === 'pass') return '✓';
  if (status === 'fail') return '✗';
  return '⚠';
}

function statusBadgeTone(status) {
  if (status === 'pass') return 'ok';
  if (status === 'fail') return 'danger';
  return 'warn';
}

export default function ProjectHealth() {
  const [projects, setProjects] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [health, setHealth] = useState(null);
  const [explanation, setExplanation] = useState(null);

  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingHealth, setLoadingHealth] = useState(false);
  const [explaining, setExplaining] = useState(false);
  const [error, setError] = useState(null);

  const requestCounterRef = useRef(0);

  const loadProjects = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const [projRes, activeRes] = await Promise.all([
        apiFetch('/api/projects'),
        apiFetch('/api/projects/active').catch(() => null)
      ]);
      const listPayload = await readJsonSafe(projRes, 'Failed to fetch projects');
      const list = Array.isArray(listPayload) ? listPayload : (listPayload?.projects || []);
      const activeData = activeRes ? await readJsonSafe(activeRes).catch(() => null) : null;
      const activeId = activeData?.project?.id || activeData?.activeProjectId || null;

      setProjects(list);
      setSelectedProjectId((prev) => {
        if (prev && list.some((p) => p.id === prev)) return prev;
        if (activeId && list.some((p) => p.id === activeId)) return activeId;
        return list[0]?.id || '';
      });
    } catch (err) {
      setError(err?.message || 'Unable to load project list.');
    } finally {
      setLoadingProjects(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
    const unsub = eventBus.subscribe('*', (ev) => {
      if (ev?.type && (ev.type.startsWith('PROJECT_') || ev.type.startsWith('WORKSPACE_'))) {
        loadProjects();
      }
    });
    return unsub;
  }, [loadProjects]);

  const loadHealth = useCallback(async (targetId = selectedProjectId) => {
    if (!targetId) {
      setHealth(null);
      return;
    }
    const reqId = ++requestCounterRef.current;
    setLoadingHealth(true);
    setError(null);
    setExplanation(null);

    try {
      const res = await apiFetch(`/api/projects/${encodeURIComponent(targetId)}/health`);
      const payload = await readJsonSafe(res, 'Failed to run project health check');
      if (requestCounterRef.current !== reqId) return;
      setHealth(payload);
    } catch (err) {
      if (requestCounterRef.current !== reqId) return;
      setHealth(null);
      setError(err?.message || 'Unable to inspect project health.');
    } finally {
      if (requestCounterRef.current === reqId) {
        setLoadingHealth(false);
      }
    }
  }, [selectedProjectId]);

  useEffect(() => {
    if (selectedProjectId) {
      loadHealth(selectedProjectId);
    }
  }, [selectedProjectId, loadHealth]);

  const handleExplainWarnings = async () => {
    if (!selectedProjectId) return;
    setExplaining(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/health/explain`, {
        method: 'POST'
      });
      const payload = await readJsonSafe(res, 'Failed to generate warning explanation');
      setExplanation(payload);
    } catch (err) {
      setError(err?.message || 'Failed to explain warnings.');
    } finally {
      setExplaining(false);
    }
  };

  const warnings = Array.isArray(health?.warnings) ? health.warnings : [];

  return (
    <div className="ph-container">
      <AppHeader
        title="PROJECT HEALTH"
        subtitle={
          health?.project
            ? `Target: ${health.project.name} (${health.project.rootPath})`
            : 'Read-only diagnostics across Git, Dependencies, Build, Tests, Environment & Security'
        }
        actions={(
          <>
            {health?.overallStatus ? (
              <StatusBadge tone={statusBadgeTone(health.overallStatus)}>
                {statusSymbol(health.overallStatus)} {health.overallStatus.toUpperCase()}
              </StatusBadge>
            ) : null}
            {projects.length > 0 ? (
              <select
                className="ph-select"
                aria-label="Target Project"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            ) : null}
            <button
              type="button"
              className="ui-btn ui-btn-primary"
              disabled={!selectedProjectId || loadingHealth}
              onClick={() => loadHealth(selectedProjectId)}
            >
              {loadingHealth ? 'Checking...' : '↻ Check Health'}
            </button>
          </>
        )}
      />

      {error ? (
        <AlertBanner tone="error" onDismiss={() => setError(null)}>
          {error}
        </AlertBanner>
      ) : null}

      <div className="ph-body">
        {loadingProjects || (loadingHealth && !health) ? (
          <LoadingState label="Running read-only project health diagnostics via Local Sentinel Agent..." />
        ) : projects.length === 0 ? (
          <EmptyState
            title="No Projects Available"
            description="Create a Sentinel Project in Projects Manager first to inspect its health."
          />
        ) : !health ? (
          <EmptyState
            title="Health Report Unavailable"
            description="Ensure the Local Sentinel Agent for this project is online and retry."
            action={(
              <button type="button" className="ui-btn ui-btn-primary" onClick={() => loadHealth(selectedProjectId)}>
                Retry Check
              </button>
            )}
          />
        ) : (
          <>
            <div className="ph-grid">
              {HEALTH_DIMENSIONS.map((dim) => {
                const check = health.checks?.[dim.id] || { status: 'warn', summary: 'Not evaluated', warnings: [] };
                const cardClass = check.status === 'fail'
                  ? 'ph-card ph-card-fail'
                  : check.status === 'warn'
                    ? 'ph-card ph-card-warn'
                    : 'ph-card';

                return (
                  <div key={dim.id} className={cardClass}>
                    <div className="ph-card-head">
                      <span className="ph-card-title">{dim.label}</span>
                      <StatusBadge tone={statusBadgeTone(check.status)}>
                        {statusSymbol(check.status)} {check.status.toUpperCase()}
                      </StatusBadge>
                    </div>
                    <div className="ph-summary">{check.summary}</div>
                    {Array.isArray(check.warnings) && check.warnings.length > 0 ? (
                      <ul className="ph-warn-list">
                        {check.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                );
              })}
            </div>

            <div className="ph-panel">
              <div className="ph-panel-head">
                <span className="ph-panel-title">
                  Active Warnings ({warnings.length})
                </span>
                <button
                  type="button"
                  className="ui-btn ui-btn-primary"
                  disabled={explaining}
                  onClick={handleExplainWarnings}
                >
                  {explaining ? 'Analyzing...' : '✦ Explain Warnings (AI)'}
                </button>
              </div>

              {warnings.length === 0 ? (
                <div className="ph-summary">All 6 project health checks passed with zero active warnings.</div>
              ) : (
                <ul className="ph-warn-list">
                  {warnings.map((w, idx) => (
                    <li key={idx}>
                      <strong>[{String(w.category || 'general').toUpperCase()}]</strong> {w.message}
                    </li>
                  ))}
                </ul>
              )}

              {explanation ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '6px' }}>
                  <div className="ph-panel-head">
                    <span className="ph-panel-title">Diagnostic Explanation</span>
                    <StatusBadge tone={explanation.usedAi ? 'purple' : 'info'}>
                      {explanation.usedAi
                        ? `${String(explanation.provider || 'AI').toUpperCase()} • ${explanation.model || ''}`
                        : 'DETERMINISTIC GUIDANCE'}
                    </StatusBadge>
                  </div>
                  <pre className="ph-explanation">{explanation.explanation}</pre>
                </div>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
