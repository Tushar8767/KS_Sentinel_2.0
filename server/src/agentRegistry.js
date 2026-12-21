/**
 * KS Sentinel 2.0 — Gateway Agent Registry
 * Module 4: Remote Machine Information
 *
 * In-memory state tracking for connected local agent instances
 * and safe read-only machine telemetry caching.
 */

const { validateAgentEndpoint, isLoopbackHttpAllowed } = require('./security/ssrfGuard');

// Stale timeout: if no heartbeat received within window, mark agent offline
const HEARTBEAT_TIMEOUT_MS = parseInt(process.env.HEARTBEAT_TIMEOUT_MS, 10) || 15000;
const CAPABILITY_TIMEOUT_MS = Math.max(1000, parseInt(process.env.CAPABILITY_TIMEOUT_MS, 10) || 10000);

class GatewayAgentRegistry {
  constructor(agentAuthService = null) {
    this.activeAgent = null;
    this.activeWsSession = null;
    this.agentAuthService = agentAuthService;
    this.auditLogger = null;
  }

  setAgentAuthService(agentAuthService) {
    this.agentAuthService = agentAuthService;
  }

  setAuditLogger(auditLogger) {
    this.auditLogger = auditLogger;
  }

  canAcceptAgentConnection(incomingId) {
    const targetId = String(incomingId);
    if (this.activeWsSession && this.activeWsSession.agentId !== targetId) {
      return false;
    }
    if (this.activeAgent && this.activeAgent.agentId !== targetId) {
      const isStale = (Date.now() - this.activeAgent.lastSeen) > HEARTBEAT_TIMEOUT_MS;
      if (!isStale && this.activeAgent.state === 'CONNECTED') {
        return false;
      }
    }
    return true;
  }

  attachWebSocketSession({ agentId, connectionId, dispatchFn, closeFn }) {
    const incomingId = String(agentId);
    if (!this.canAcceptAgentConnection(incomingId)) {
      const err = new Error('Another active agent session is already connected.');
      err.status = 409;
      err.code = 'AGENT_SLOT_OCCUPIED';
      throw err;
    }

    const previous = this.activeWsSession;
    this.activeWsSession = {
      agentId: incomingId,
      connectionId,
      dispatchFn,
      closeFn,
      connectedAt: Date.now()
    };

    if (previous && previous.connectionId !== connectionId && typeof previous.closeFn === 'function') {
      previous.closeFn(1000, 'Replaced by newer agent connection');
    }

    if (this.activeAgent && this.activeAgent.agentId === incomingId) {
      this.activeAgent.lastSeen = Date.now();
      this.activeAgent.state = 'CONNECTED';
    }

    return this.activeWsSession;
  }

  detachWebSocketSession(connectionId, reason = '') {
    if (!this.activeWsSession || this.activeWsSession.connectionId !== connectionId) {
      return false;
    }

    const disconnectedAgentId = this.activeWsSession.agentId;
    this.activeWsSession = null;

    if (this.activeAgent && this.activeAgent.agentId === disconnectedAgentId) {
      const hasUsableHttpFallback = Boolean(this.activeAgent.endpoint) && isLoopbackHttpAllowed();
      if (!hasUsableHttpFallback) {
        this.activeAgent.state = 'OFFLINE';
        this.activeAgent.disconnectedAt = new Date().toISOString();
        this.activeAgent.disconnectReason = reason || 'WebSocket tunnel disconnected';
      }
    }

    return true;
  }

  getActiveWebSocketConnectionId() {
    return this.activeWsSession ? this.activeWsSession.connectionId : null;
  }

  /**
   * Register or update an agent (with anti-hijack active slot protection).
   */
  registerAgent(payload) {
    if (!payload || !payload.agentId || !payload.protocolVersion) {
      throw new Error('Invalid agent registration payload: agentId and protocolVersion required.');
    }

    const incomingId = String(payload.agentId);
    if (!this.canAcceptAgentConnection(incomingId)) {
      const err = new Error('Another active agent session is already connected.');
      err.status = 409;
      err.code = 'AGENT_SLOT_OCCUPIED';
      throw err;
    }

    const normalizedEndpoint = (payload.endpoint !== undefined && payload.endpoint !== null && String(payload.endpoint).trim() !== '')
      ? validateAgentEndpoint(String(payload.endpoint))
      : null;

    this.activeAgent = {
      agentId: String(payload.agentId),
      agentName: String(payload.agentName || 'Local Sentinel Agent'),
      agentVersion: String(payload.agentVersion || '2.0.0'),
      protocolVersion: String(payload.protocolVersion),
      platform: String(payload.platform || 'unknown'),
      arch: String(payload.arch || 'unknown'),
      nodeVersion: String(payload.nodeVersion || 'unknown'),
      capabilities: Array.isArray(payload.capabilities) ? payload.capabilities : [],
      machineInfo: payload.machineInfo || null,
      endpoint: normalizedEndpoint,
      capabilityHandler: typeof payload.capabilityHandler === 'function' ? payload.capabilityHandler : null,
      registeredAt: new Date().toISOString(),
      lastSeen: Date.now(),
      state: 'CONNECTED'
    };

    return {
      status: 'registered',
      gatewayVersion: '2.0.0',
      heartbeatIntervalMs: 5000,
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Directly assign an in-process capability handler (useful for testing or direct IPC).
   */
  setCapabilityHandler(handler) {
    if (this.activeAgent) {
      this.activeAgent.capabilityHandler = handler;
    }
  }

  /**
   * Execute an explicit capability on the connected agent.
   * Dispatches via local loopback HTTP endpoint or direct capability handler.
   */
  async executeCapability(capability, params = {}) {
    const agentId = this.activeAgent?.agentId || 'none';
    const recordCap = (outcome, status, code) => {
      if (this.auditLogger && typeof this.auditLogger.record === 'function') {
        this.auditLogger.record({
          event: 'capability.execute',
          actor: agentId,
          role: 'gateway',
          outcome,
          target: capability,
          status,
          detail: {
            workspaceRoot: params?.rootPath || null,
            relativePath: params?.relativePath || null,
            ...(code ? { code } : {})
          }
        });
      }
    };

    try {
      const result = await this._dispatchCapability(capability, params);
      recordCap('success', 200);
      return result;
    } catch (err) {
      recordCap('error', err.status || 500, err.code);
      throw err;
    }
  }

  async _dispatchCapability(capability, params = {}) {
    const status = this.getStatus();
    if (!status.connected || !this.activeAgent) {
      const err = new Error('Local Sentinel Agent is unavailable or offline');
      err.status = 409;
      err.code = 'AGENT_UNAVAILABLE';
      throw err;
    }

    const hasCap = this.activeAgent.capabilities.some((c) => {
      const id = typeof c === 'string' ? c : c?.id;
      const enabled = typeof c === 'object' ? c.enabled !== false : true;
      return id === capability && enabled;
    });

    if (!hasCap) {
      const err = new Error(`Capability '${capability}' is not registered or supported by active agent`);
      err.status = 400;
      err.code = 'CAPABILITY_NOT_SUPPORTED';
      throw err;
    }

    // Prioritize direct in-process capability handler if registered
    if (typeof this.activeAgent.capabilityHandler === 'function') {
      return await this.activeAgent.capabilityHandler(capability, params);
    }

    // Primary Phase 1 transport: Active authenticated Agent WebSocket tunnel
    if (
      this.activeWsSession &&
      this.activeWsSession.agentId === this.activeAgent.agentId &&
      typeof this.activeWsSession.dispatchFn === 'function'
    ) {
      return await this.activeWsSession.dispatchFn(capability, params);
    }

    // Development-only fallback: validated agent loopback HTTP endpoint (fail closed in production)
    if (this.activeAgent.endpoint && isLoopbackHttpAllowed()) {
      const validatedEndpoint = validateAgentEndpoint(this.activeAgent.endpoint);
      const bodyStr = JSON.stringify({
        agentId: this.activeAgent.agentId,
        capability,
        params
      });
      const headers = { 'Content-Type': 'application/json' };
      if (this.agentAuthService && this.agentAuthService.isConfigured()) {
        Object.assign(
          headers,
          this.agentAuthService.signGatewayRequest({
            agentId: this.activeAgent.agentId,
            method: 'POST',
            requestPath: '/api/capability/execute',
            rawBody: bodyStr
          })
        );
      }

      let response;
      try {
        response = await fetch(`${validatedEndpoint}/api/capability/execute`, {
          method: 'POST',
          headers,
          body: bodyStr,
          redirect: 'error',
          signal: AbortSignal.timeout(CAPABILITY_TIMEOUT_MS)
        });
      } catch (fetchErr) {
        const isTimeout = fetchErr && (fetchErr.name === 'TimeoutError' || fetchErr.name === 'AbortError');
        const err = new Error(isTimeout
          ? 'Agent capability request timed out'
          : 'Failed to reach local agent capability endpoint');
        err.status = isTimeout ? 504 : 502;
        err.code = isTimeout ? 'AGENT_TIMEOUT' : 'AGENT_UNREACHABLE';
        throw err;
      }

      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.success) {
        const rawCode = Number(result.code || response.status);
        const safeStatus = Number.isInteger(rawCode) && rawCode >= 400 && rawCode <= 599 ? rawCode : 502;
        const err = new Error(result.error || `Agent capability execution failed with HTTP ${response.status}`);
        err.status = safeStatus;
        throw err;
      }

      return result.data;
    }

    const err = new Error('Local Sentinel Agent capability transport channel is unavailable');
    err.status = 503;
    err.code = 'TRANSPORT_UNAVAILABLE';
    throw err;
  }

  /**
   * Process periodic heartbeat.
   */
  processHeartbeat(payload) {
    if (!this.activeAgent) {
      return { status: 'unregistered', message: 'Agent not registered' };
    }

    if (this.activeAgent.agentId !== payload.agentId) {
      return { status: 'mismatch', message: 'Agent ID mismatch' };
    }

    this.activeAgent.lastSeen = Date.now();
    this.activeAgent.state = payload.state === 'CONNECTED' ? 'CONNECTED' : payload.state || 'CONNECTED';
    this.activeAgent.uptimeSeconds = payload.uptimeSeconds || 0;
    if (payload.machineInfo) {
      this.activeAgent.machineInfo = payload.machineInfo;
    }

    return {
      status: 'acknowledged',
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Mark agent as disconnected.
   */
  disconnectAgent(agentId, reason = '') {
    if (this.activeWsSession && this.activeWsSession.agentId === agentId) {
      const stale = this.activeWsSession;
      this.activeWsSession = null;
      if (typeof stale.closeFn === 'function') {
        stale.closeFn(1000, reason || 'Agent disconnected');
      }
    }
    if (this.activeAgent && this.activeAgent.agentId === agentId) {
      this.activeAgent.state = 'OFFLINE';
      this.activeAgent.disconnectedAt = new Date().toISOString();
      this.activeAgent.disconnectReason = reason;
      return { status: 'disconnected', agentId };
    }
    return { status: 'not_found' };
  }

  /**
   * Get safe agent status report for Dashboard and client Web OS.
   */
  getStatus() {
    if (!this.activeAgent) {
      return {
        connected: false,
        state: 'NOT_CONNECTED',
        agent: null,
        timestamp: new Date().toISOString()
      };
    }

    // Check if heartbeat is stale
    const isStale = (Date.now() - this.activeAgent.lastSeen) > HEARTBEAT_TIMEOUT_MS;
    const currentState = isStale ? 'OFFLINE' : this.activeAgent.state;
    const isConnected = !isStale && currentState === 'CONNECTED';

    const isWsActive = Boolean(
      this.activeWsSession &&
      this.activeAgent &&
      this.activeWsSession.agentId === this.activeAgent.agentId
    );
    const hasHttpFallback = Boolean(this.activeAgent?.endpoint) && isLoopbackHttpAllowed();
    const transport = isWsActive ? 'websocket' : (hasHttpFallback ? 'http-loopback' : 'none');

    return {
      connected: isConnected,
      state: currentState,
      transport,
      agent: {
        agentId: this.activeAgent.agentId,
        agentName: this.activeAgent.agentName,
        agentVersion: this.activeAgent.agentVersion,
        protocolVersion: this.activeAgent.protocolVersion,
        platform: this.activeAgent.platform,
        arch: this.activeAgent.arch,
        capabilitiesCount: this.activeAgent.capabilities.length,
        registeredAt: this.activeAgent.registeredAt,
        lastSeen: new Date(this.activeAgent.lastSeen).toISOString(),
        uptimeSeconds: this.activeAgent.uptimeSeconds || 0
      },
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Get safe, read-only remote machine information.
   * Module 4: Remote Machine Information
   */
  getMachineInfo() {
    if (!this.activeAgent) {
      return {
        available: false,
        state: 'NOT_CONNECTED',
        machine: null,
        message: 'Machine information unavailable: Local Sentinel Agent is not connected.',
        timestamp: new Date().toISOString()
      };
    }

    const isStale = (Date.now() - this.activeAgent.lastSeen) > HEARTBEAT_TIMEOUT_MS;
    if (isStale || this.activeAgent.state === 'OFFLINE') {
      return {
        available: false,
        state: 'OFFLINE',
        machine: null,
        message: 'Machine information unavailable: Local Sentinel Agent is offline.',
        timestamp: new Date().toISOString()
      };
    }

    if (!this.activeAgent.machineInfo) {
      return {
        available: false,
        state: this.activeAgent.state,
        machine: null,
        message: 'Machine information pending collection.',
        timestamp: new Date().toISOString()
      };
    }

    return {
      available: true,
      state: 'CONNECTED',
      agent: {
        agentId: this.activeAgent.agentId,
        agentVersion: this.activeAgent.agentVersion
      },
      ...this.activeAgent.machineInfo,
      timestamp: new Date().toISOString()
    };
  }
}

const agentRegistry = new GatewayAgentRegistry();

module.exports = {
  agentRegistry,
  GatewayAgentRegistry
};
