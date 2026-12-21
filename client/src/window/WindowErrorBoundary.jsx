/**
 * KS Sentinel 2.0 — Window Error Boundary
 * Phase 3 / P3-2: Isolates per-application render errors inside a window frame
 */

import React from 'react';

export default class WindowErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      errorMessage: error && error.message ? error.message : 'An unexpected application error occurred.'
    };
  }

  componentDidCatch(error) {
    console.error(`[WindowErrorBoundary:${this.props.appId || 'unknown'}]`, error);
  }

  handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          style={{
            padding: '20px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            color: 'var(--text-main)'
          }}
        >
          <div style={{ color: 'var(--accent-red)', fontFamily: 'var(--font-mono)', fontSize: '13px', fontWeight: 600 }}>
            ⚠ {this.props.windowTitle || 'Application'} encountered a runtime error
          </div>
          <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', fontSize: '12px' }}>
            {this.state.errorMessage}
          </div>
          <div>
            <button
              type="button"
              onClick={this.handleReset}
              style={{
                padding: '6px 12px',
                borderRadius: '4px',
                border: '1px solid var(--border-color)',
                background: 'rgba(0, 229, 255, 0.1)',
                color: 'var(--accent-cyan)',
                fontFamily: 'var(--font-mono)',
                fontSize: '11px',
                cursor: 'pointer'
              }}
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
