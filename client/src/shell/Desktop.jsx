/**
 * KS Sentinel 2.0 — Desktop Shell
 * Module 1: Web OS Shell, interactive desktop canvas & window shortcuts in Phase 5 / P5-2
 *
 * Full-viewport desktop compositor: TopBar → Desktop Surface + WindowManager → Dock.
 */

import React, { useState, useEffect, useCallback } from 'react';
import TopBar from './TopBar';
import Dock from './Dock';
import CommandBar from './CommandBar';
import WindowManager from '../window/WindowManager';
import { useWindows } from '../window/windowStore';
import { appRegistry } from '../registry/appRegistry';
import { telemetryStore } from '../services/telemetryStore';

const FEATURED_APP_IDS = [
  'dashboard',
  'file-manager',
  'workspace-manager',
  'project-manager',
  'broker-policy',
  'machine-manager',
  'git-center',
  'ai-center',
];

export default function Desktop() {
  const [commandBarOpen, setCommandBarOpen] = useState(false);
  const [telemetrySnap, setTelemetrySnap] = useState(() => telemetryStore.getSnapshot());
  const { windows, activeWindowId, openApp, snapWindow, maximizeWindow, tileWindows, cascadeWindows } = useWindows();

  const toggleCommandBar = useCallback(() => {
    setCommandBarOpen((prev) => !prev);
  }, []);

  const closeCommandBar = useCallback(() => {
    setCommandBarOpen(false);
  }, []);

  useEffect(() => {
    return telemetryStore.subscribe((snap) => setTelemetrySnap(snap));
  }, []);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandBar();
        return;
      }
      if (!commandBarOpen && activeWindowId && e.altKey && e.shiftKey) {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          snapWindow(activeWindowId, 'left');
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          snapWindow(activeWindowId, 'right');
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          maximizeWindow(activeWindowId);
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [toggleCommandBar, commandBarOpen, activeWindowId, snapWindow, maximizeWindow]);

  const visibleWindows = windows.filter((w) => !w.minimized);
  const featuredApps = FEATURED_APP_IDS
    .map((id) => appRegistry.find((a) => a.id === id))
    .filter(Boolean);
  const hostOnline = Boolean(telemetrySnap.data?.available);

  return (
    <div className="desktop">
      <TopBar onToggleCommandBar={toggleCommandBar} />

      <div className="desktop-workspace">
        <div
          className={`desktop-surface ${visibleWindows.length > 0 ? 'desktop-surface-background' : ''}`}
          aria-label="Workspace desktop"
        >
          {visibleWindows.length === 0 && (
            <div className="desktop-home-canvas">
              <div className="desktop-hero-card">
                <div className="desktop-hero-row">
                  <div>
                    <div className="desktop-hero-title">KS SENTINEL 2.0 WORKSPACE OS</div>
                    <div className="desktop-hero-subtitle">
                      {hostOnline
                        ? `Connected host: ${telemetrySnap.data?.machine?.hostname || 'Host'} (${telemetrySnap.data?.machine?.platform || 'win32'})`
                        : 'Gateway online • Launch a Control Center or connect Local Sentinel Agent'}
                    </div>
                  </div>
                  <div className="desktop-hero-actions">
                    <button
                      type="button"
                      className="ui-btn ui-btn-primary"
                      onClick={toggleCommandBar}
                    >
                      ⌘ Command Palette (Ctrl+K)
                    </button>
                  </div>
                </div>
              </div>

              <div className="desktop-launcher-grid" role="list" aria-label="Pinned desktop applications">
                {featuredApps.map((app) => {
                  const openWin = windows.find((w) => w.appId === app.id);
                  return (
                    <button
                      key={app.id}
                      type="button"
                      role="listitem"
                      className="desktop-tile"
                      onClick={() => openApp(app.id)}
                    >
                      <span className="desktop-tile-icon" aria-hidden="true">{app.icon}</span>
                      <div className="desktop-tile-meta">
                        <span className="desktop-tile-name">{app.name}</span>
                        <span className="desktop-tile-desc">
                          {openWin?.minimized ? 'Minimized — click to restore' : app.description}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="desktop-shortcut-strip">
                <span><strong>Ctrl+K</strong> Command Bar</span>
                <span><strong>Alt+Shift+← / →</strong> Snap Window</span>
                <span><strong>Alt+Shift+↑</strong> Maximize</span>
                <span><strong>Double-Click Titlebar</strong> Toggle Maximize</span>
                {windows.length > 0 && (
                  <>
                    <button type="button" className="ui-btn" onClick={() => tileWindows()}>Tile Open</button>
                    <button type="button" className="ui-btn" onClick={() => cascadeWindows()}>Cascade</button>
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        <WindowManager />
      </div>

      <Dock />

      <CommandBar isOpen={commandBarOpen} onClose={closeCommandBar} />
    </div>
  );
}
