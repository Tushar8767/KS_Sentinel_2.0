/**
 * KS Sentinel 2.0 — Command Bar
 * Module 1: Web OS Shell, keyboard suggestion navigation & window layouts in Phase 5 / P5-2
 *
 * Application launcher foundation. Maps ONLY to registered shell applications & safe window layouts.
 * No shell/terminal/PowerShell/filesystem/OS commands.
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { searchApps, appRegistry } from '../registry/appRegistry';
import { useWindows } from '../window/windowStore';
import { eventBus, EventTypes } from '../events/eventBus';

export default function CommandBar({ isOpen, onClose }) {
  const [input, setInput] = useState('');
  const [results, setResults] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef(null);
  const { openApp, closeWindow, windows, tileWindows, cascadeWindows } = useWindows();

  useEffect(() => {
    if (isOpen && inputRef.current) {
      setInput('');
      setResults([]);
      setSelectedIndex(0);
      inputRef.current.focus();
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  const suggestions = useMemo(() => (input.trim() ? searchApps(input) : []), [input]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [input]);

  const executeCommand = useCallback(
    (rawInput) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return;

      eventBus.publish(EventTypes.COMMAND_EXECUTED, { command: trimmed });

      const parts = trimmed.split(/\s+/);
      const cmd = parts[0].toLowerCase();
      const arg = parts.slice(1).join(' ');

      if (cmd === 'open' && arg) {
        const matches = searchApps(arg);
        if (matches.length > 0) {
          openApp(matches[0].id);
          setResults([{ type: 'success', text: `Opened: ${matches[0].name}` }]);
        } else {
          setResults([{ type: 'error', text: `No application found matching "${arg}"` }]);
        }
      } else if (cmd === 'close' && arg) {
        const matches = searchApps(arg);
        if (matches.length > 0) {
          const win = windows.find((w) => w.appId === matches[0].id);
          if (win) {
            closeWindow(win.instanceId);
            setResults([{ type: 'success', text: `Closed: ${matches[0].name}` }]);
          } else {
            setResults([{ type: 'info', text: `${matches[0].name} is not open` }]);
          }
        } else {
          setResults([{ type: 'error', text: `No application found matching "${arg}"` }]);
        }
      } else if (cmd === 'tile') {
        tileWindows();
        onClose();
      } else if (cmd === 'cascade') {
        cascadeWindows();
        onClose();
      } else if (cmd === 'apps') {
        setResults(
          appRegistry.map((app) => ({
            type: 'info',
            text: `${app.icon} ${app.name} — ${app.description}`,
          }))
        );
      } else if (cmd === 'help') {
        setResults([
          { type: 'info', text: 'Available commands:' },
          { type: 'info', text: '  open <app name>   — Launch or focus an application' },
          { type: 'info', text: '  close <app name>  — Close an application window' },
          { type: 'info', text: '  tile / cascade    — Arrange visible windows' },
          { type: 'info', text: '  apps              — List all registered applications' },
          { type: 'info', text: '  help              — Show this help text' },
        ]);
      } else if (suggestions.length > 0) {
        const chosen = suggestions[selectedIndex] || suggestions[0];
        openApp(chosen.id);
        onClose();
      } else {
        setResults([
          { type: 'error', text: `Unknown command: "${trimmed}"` },
          { type: 'info', text: 'Type "help" for available commands.' },
        ]);
      }
    },
    [openApp, closeWindow, windows, tileWindows, cascadeWindows, onClose, suggestions, selectedIndex]
  );

  const handleSubmit = (e) => {
    e.preventDefault();
    executeCommand(input);
    setInput('');
  };

  const handleInputKeyDown = (e) => {
    if (suggestions.length === 0 || results.length > 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + suggestions.length) % suggestions.length);
    }
  };

  const handleSuggestionClick = (appId) => {
    openApp(appId);
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div className="commandbar-overlay" onClick={onClose}>
      <div
        className="commandbar"
        role="dialog"
        aria-modal="true"
        aria-label="Command bar"
        onClick={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit} className="commandbar-form">
          <span className="commandbar-prompt" aria-hidden="true">›</span>
          <input
            ref={inputRef}
            className="commandbar-input"
            type="text"
            aria-label="Command input"
            value={input}
            onKeyDown={handleInputKeyDown}
            onChange={(e) => {
              setInput(e.target.value);
              setResults([]);
            }}
            placeholder="Search apps or type command (help, tile, cascade)..."
            autoComplete="off"
            spellCheck="false"
          />
        </form>

        {suggestions.length > 0 && results.length === 0 && (
          <div className="commandbar-suggestions" role="listbox" aria-label="Application suggestions">
            {suggestions.map((app, idx) => (
              <button
                type="button"
                key={app.id}
                role="option"
                aria-selected={idx === selectedIndex}
                className={`commandbar-suggestion ${idx === selectedIndex ? 'commandbar-suggestion-active' : ''}`}
                onClick={() => handleSuggestionClick(app.id)}
              >
                <span className="commandbar-suggestion-icon" aria-hidden="true">{app.icon}</span>
                <span className="commandbar-suggestion-name">{app.name}</span>
                <span className="commandbar-suggestion-desc">{app.description}</span>
              </button>
            ))}
          </div>
        )}

        {results.length > 0 && (
          <div className="commandbar-results">
            {results.map((r, i) => (
              <div key={i} className={`commandbar-result commandbar-result-${r.type}`}>
                {r.text}
              </div>
            ))}
          </div>
        )}

        <div className="commandbar-footer">
          <span>↑↓ Navigate</span>
          <span>↵ Launch / Run</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
