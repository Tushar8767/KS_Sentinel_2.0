/**
 * KS Sentinel 2.0 — TopBar
 * Module 1: Web OS Shell, live telemetry & unread counter in Phase 5 / P5-2
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import NotificationCenter from '../notifications/NotificationCenter';
import { useWindows } from '../window/windowStore';
import { eventBus } from '../events/eventBus';
import { useAuth } from '../auth/AuthContext';
import { apiFetch } from '../auth/apiClient';
import { telemetryStore } from '../services/telemetryStore';

export default function TopBar({ onToggleCommandBar }) {
  const { openApp } = useWindows();
  const { user, logout } = useAuth();
  const [time, setTime] = useState(new Date());
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsOpenRef = useRef(false);
  notificationsOpenRef.current = notificationsOpen;
  const [unreadCount, setUnreadCount] = useState(0);
  const [activeWorkspace, setActiveWorkspace] = useState(null);
  const [activeProject, setActiveProject] = useState(null);
  const [telemetrySnap, setTelemetrySnap] = useState(() => telemetryStore.getSnapshot());

  const fetchActiveWorkspaceAndProject = useCallback(() => {
    apiFetch('/api/workspaces/active')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.active && data.workspace) {
          setActiveWorkspace(data.workspace);
          apiFetch('/api/projects/active')
            .then((pRes) => (pRes.ok ? pRes.json() : null))
            .then((pData) => {
              if (pData && pData.active && pData.project) {
                setActiveProject(pData.project);
              } else {
                setActiveProject(null);
              }
            })
            .catch(() => setActiveProject(null));
        } else {
          setActiveWorkspace(null);
          setActiveProject(null);
        }
      })
      .catch(() => {
        setActiveWorkspace(null);
        setActiveProject(null);
      });
  }, []);

  useEffect(() => {
    fetchActiveWorkspaceAndProject();
    const unsub = eventBus.subscribe('*', (evt) => {
      if (evt.type && (evt.type.startsWith('WORKSPACE_') || evt.type.startsWith('PROJECT_'))) {
        fetchActiveWorkspaceAndProject();
      }
      setUnreadCount((prev) => (notificationsOpenRef.current ? 0 : Math.min(99, prev + 1)));
    });
    return unsub;
  }, [fetchActiveWorkspaceAndProject]);

  useEffect(() => {
    return telemetryStore.subscribe((snap) => setTelemetrySnap(snap));
  }, []);

  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const toggleNotifications = useCallback((e) => {
    e.stopPropagation();
    setNotificationsOpen((prev) => {
      const next = !prev;
      if (next) setUnreadCount(0);
      return next;
    });
  }, []);

  const closeNotifications = useCallback(() => {
    setNotificationsOpen(false);
  }, []);

  const agentAvailable = Boolean(telemetrySnap.data?.available);
  const statusState = telemetrySnap.data
    ? (agentAvailable ? 'online' : 'offline')
    : 'checking';
  const statusLabel =
    statusState === 'online'
      ? 'AGENT ONLINE'
      : statusState === 'offline'
      ? 'AGENT OFFLINE'
      : 'CONNECTING';

  const formattedTime = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const formattedDate = time.toLocaleDateString([], { month: 'short', day: 'numeric' });

  return (
    <div className="topbar">
      {/* Left: Identity */}
      <div className="topbar-left">
        <span className="topbar-logo" aria-hidden="true">⬡</span>
        <span className="topbar-title">KS SENTINEL</span>
        <span className="topbar-version">2.0</span>
      </div>

      {/* Center: Live Telemetry Status, Active Workspace & Active Project */}
      <div className="topbar-center">
        <button
          type="button"
          className="topbar-status-wrap topbar-status-btn"
          onClick={() => openApp('machine-manager')}
          title={telemetrySnap.data?.machine?.hostname
            ? `Host: ${telemetrySnap.data.machine.hostname} — Open Machines`
            : 'Open Multi-Machine Center'}
          aria-label={`Agent connectivity: ${statusLabel}. Open Machines`}
        >
          <span className={`topbar-status-dot topbar-status-dot-${statusState}`} />
          <span className="topbar-status-text">{statusLabel}</span>
        </button>

        <button
          type="button"
          className="topbar-pill-btn topbar-pill-workspace"
          onClick={() => openApp('workspace-manager')}
          title="Click to open Workspace Manager"
          aria-label={`Active workspace: ${activeWorkspace ? activeWorkspace.name : 'No Workspace'}. Open Workspace Manager`}
        >
          <span aria-hidden="true">⧉</span>
          <span className="topbar-pill-label">{activeWorkspace ? activeWorkspace.name : 'No Workspace'}</span>
          <span aria-hidden="true" style={{ color: activeWorkspace ? 'var(--accent-green)' : 'var(--text-muted)', fontSize: '8px' }}>
            {activeWorkspace ? '●' : '○'}
          </span>
        </button>

        {activeWorkspace && (
          <>
            <span className="topbar-crumb-sep" aria-hidden="true">/</span>
            <button
              type="button"
              className="topbar-pill-btn topbar-pill-project"
              onClick={() => openApp('project-manager')}
              title="Click to open Project Manager"
              aria-label={`Active project: ${activeProject ? activeProject.name : 'No Project'}. Open Project Manager`}
            >
              <span aria-hidden="true">◲</span>
              <span className="topbar-pill-label">{activeProject ? activeProject.name : 'No Project'}</span>
              <span aria-hidden="true" style={{ color: activeProject ? 'var(--accent-green)' : 'var(--text-muted)', fontSize: '8px' }}>
                {activeProject ? '●' : '○'}
              </span>
            </button>
          </>
        )}
      </div>

      {/* Right: Command Bar, Clock, Notifications, Operator */}
      <div className="topbar-right">
        <button
          type="button"
          className="topbar-btn"
          onClick={onToggleCommandBar}
          title="Command Bar (Ctrl+K)"
          aria-label="Open command bar"
        >
          ⌘
        </button>

        <div className="topbar-datetime">
          <span className="topbar-time">{formattedTime}</span>
          <span className="topbar-date">{formattedDate}</span>
        </div>

        <div className="topbar-notification-wrapper">
          <button
            type="button"
            className="topbar-btn topbar-bell"
            data-notification-toggle="true"
            onClick={toggleNotifications}
            title="Notifications"
            aria-label={unreadCount > 0 ? `Toggle notifications (${unreadCount} unread)` : 'Toggle notifications'}
            aria-expanded={notificationsOpen}
          >
            ◆
            {unreadCount > 0 ? (
              <span className="topbar-bell-badge" aria-hidden="true">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            ) : null}
          </button>
          <NotificationCenter
            isOpen={notificationsOpen}
            onClose={closeNotifications}
            onOpenApp={openApp}
          />
        </div>

        <div className="topbar-auth-controls">
          <span className="topbar-operator-badge" title="Signed-in operator">
            ◉ {user?.username || 'operator'}
          </span>
          <button
            type="button"
            className="topbar-logout-btn"
            onClick={logout}
            title="Sign out of KS Sentinel"
            aria-label="Sign out"
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
}
