/**
 * KS Sentinel 2.0 — TopBar
 * Module 1: Web OS Shell
 *
 * System bar with identity, status placeholders, clock, and notification bell.
 */

import React, { useState, useEffect, useCallback } from 'react';
import NotificationCenter from '../notifications/NotificationCenter';
import { useWindows } from '../window/windowStore';
import { eventBus } from '../events/eventBus';
import { useAuth } from '../auth/AuthContext';
import { apiFetch } from '../auth/apiClient';

export default function TopBar({ onToggleCommandBar }) {
  const { openApp } = useWindows();
  const { user, logout } = useAuth();
  const [time, setTime] = useState(new Date());
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activeWorkspace, setActiveWorkspace] = useState(null);
  const [activeProject, setActiveProject] = useState(null);

  const fetchActiveWorkspaceAndProject = useCallback(() => {
    apiFetch('/api/workspaces/active')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.active && data.workspace) {
          setActiveWorkspace(data.workspace);
          // Fetch active project for this workspace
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
      if (
        evt.type &&
        (evt.type.startsWith('WORKSPACE_') || evt.type.startsWith('PROJECT_'))
      ) {
        fetchActiveWorkspaceAndProject();
      }
    });
    return unsub;
  }, [fetchActiveWorkspaceAndProject]);

  useEffect(() => {
    const interval = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(interval);
  }, []);

  const toggleNotifications = useCallback((e) => {
    e.stopPropagation();
    setNotificationsOpen((prev) => !prev);
  }, []);

  const closeNotifications = useCallback(() => {
    setNotificationsOpen(false);
  }, []);

  const formattedTime = time.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const formattedDate = time.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
  });

  return (
    <div className="topbar">
      {/* Left: Identity */}
      <div className="topbar-left">
        <span className="topbar-logo">⬡</span>
        <span className="topbar-title">KS SENTINEL</span>
        <span className="topbar-version">2.0</span>
      </div>

      {/* Center: System Status, Active Workspace & Active Project */}
      <div className="topbar-center">
        <div className="topbar-status-wrap">
          <span className="topbar-status-dot" />
          <span className="topbar-status-text">SYSTEM READY</span>
        </div>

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

      {/* Right: Clock, Notifications, Placeholders */}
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
            aria-label="Toggle notifications"
            aria-expanded={notificationsOpen}
          >
            ◆
          </button>
          <NotificationCenter
            isOpen={notificationsOpen}
            onClose={closeNotifications}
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
