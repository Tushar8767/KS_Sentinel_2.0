/**
 * KS Sentinel 2.0 — Notification Center
 * Module 1: Web OS Shell
 *
 * Subscribes to the EventBus and displays recent shell events.
 * Future modules can publish domain events (security, agent, etc.) here.
 */

import React, { useState, useEffect, useRef } from 'react';
import { eventBus } from '../events/eventBus';
import { getEventDescription } from './notificationUtils';

const MAX_NOTIFICATIONS = 50;

function formatTime(ts) {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function NotificationCenter({ isOpen, onClose }) {
  const [notifications, setNotifications] = useState([]);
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

  // Close on outside click (skip the TopBar toggle button so its click cleanly toggles) or Escape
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

  return (
    <div
      className="notification-center"
      ref={panelRef}
      role="region"
      aria-label="Event notifications"
    >
      <div className="notification-header">
        <span>Events</span>
        <button
          type="button"
          className="notification-clear-btn"
          onClick={() => setNotifications([])}
          aria-label="Clear notifications"
        >
          Clear
        </button>
      </div>
      <div className="notification-list">
        {notifications.length === 0 ? (
          <div className="notification-empty">No recent events</div>
        ) : (
          notifications.map((n) => (
            <div key={n.id} className="notification-item">
              <span className="notification-time">{formatTime(n.timestamp)}</span>
              <span className="notification-desc">{getEventDescription(n)}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
