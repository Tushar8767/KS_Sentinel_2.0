/**
 * KS Sentinel 2.0 — Window Error Boundary
 * Phase 3 / P3-2, styled onto Phase 5 tokens in P5-2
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
        <div role="alert" className="window-error-boundary">
          <div className="window-error-title">
            ⚠ {this.props.windowTitle || 'Application'} encountered a runtime error
          </div>
          <div className="window-error-message">
            {this.state.errorMessage}
          </div>
          <div>
            <button
              type="button"
              onClick={this.handleReset}
              className="ui-btn ui-btn-primary"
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
