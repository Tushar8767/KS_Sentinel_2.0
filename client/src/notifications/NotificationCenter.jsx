/**
 * KS Sentinel 2.0 — Notification Center
 * Module 1: Web OS Shell, severity indicators & security filtering in Phase 5 / P5-3
 */

import React, { useState, useEffect, useRef } from 'react';
import { eventBus } from '../events/eventBus';
import { getEventDescription, getEventSeverity, isSecurityEvent } from './notificationUtils';

const MAX_NOTIFICATIONS = 50;

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function NotificationCenter({ isOpen, onClose, onOpenApp = null }) {
  const [notifications, setNotifications] = useState([]);
  const [filter, setFilter] = useState('all');
  const panelRef = useRef(null);

  useEffect(() => {
    const unsubscribe = eventBus.subscribe('*', (event) => {
      setNotifications((prev) => {
        const next = [{ id: `${event.timestamp}_${Math.random()}`, ...event }, ...prev];
        return next.slice(0, MAX_NOTIFICATIONS);
      });
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleClick = (e) => {
      if (e.target && typeof e.target.closest === 'function' && e.target.closest('[data-notification-toggle="true"]')) {
        return;
      }
      if (panelRef.current && !panelRef.current.contains(e.target)) {
        onClose();
      }
    };
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('pointerdown', handleClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const visibleItems = filter === 'security'
    ? notifications.filter(isSecurityEvent)
    : notifications;

  return (
    <div
      className="notification-center"
      ref={panelRef}
      role="region"
      aria-label="Event notifications"
    >
      <div className="notification-header">
        <span>Events ({visibleItems.length})</span>
        <div className="notification-header-actions">
          <button
            type="button"
            className={`notification-filter-btn ${filter === 'all' ? 'notification-filter-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            All
          </button>
          <button
            type="button"
            className={`notification-filter-btn ${filter === 'security' ? 'notification-filter-active' : ''}`}
            onClick={() => setFilter('security')}
          >
            Security
          </button>
          <button
            type="button"
            className="notification-clear-btn"
            onClick={() => setNotifications([])}
            aria-label="Clear notifications"
          >
            Clear
          </button>
        </div>
      </div>
      <div className="notification-list">
        {visibleItems.length === 0 ? (
          <div className="notification-empty">
            {filter === 'security' ? 'No security events recorded' : 'No recent events'}
          </div>
        ) : (
          visibleItems.map((n) => {
            const severity = getEventSeverity(n);
            const targetApp = n.payload?.appId;
            return (
              <div key={n.id} className={`notification-item notification-severity-${severity}`}>
                <span className={`notification-dot notification-dot-${severity}`} aria-hidden="true" />
                <span className="notification-time">{formatTime(n.timestamp)}</span>
                <span className="notification-desc">{getEventDescription(n)}</span>
                {onOpenApp && targetApp ? (
                  <button
                    type="button"
                    className="notification-open-btn"
                    onClick={() => {
                      onOpenApp(targetApp);
                      onClose();
                    }}
                    aria-label={`Open ${targetApp}`}
                  >
                    Open
                  </button>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
