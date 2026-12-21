/**
 * KS Sentinel 2.0 — Gateway Agent Registry & Multi-Machine Router
 * Module 4 / Phase 4 P4-3: Multi-Agent Identity, Revocation & Target Routing
 *
 * Tracks multiple concurrent Local Sentinel Agent instances keyed by `agentId`,
 * enforces per-agent slot protection and immediate revocation termination,
 * routes capabilities strictly to the target agent, and preserves single-agent
 * backward compatibility for Phase 0-3 callers.
 */

const { validateAgentEndpoint, isLoopbackHttpAllowed } = require('./security/ssrfGuard');

const HEARTBEAT_TIMEOUT_MS = parseInt(process.env.HEARTBEAT_TIMEOUT_MS, 10) || 15000;
const CAPABILITY_TIMEOUT_MS = Math.max(1000, parseInt(process.env.CAPABILITY_TIMEOUT_MS, 10) || 10000);

class GatewayAgentRegistry {
  constructor(agentAuthService = null, options = {}) {
    this.agents = new Map();
    this.wsSessions = new Map();
    this.primaryAgentId = null;
    this.multiAgentOverride = options.multiAgent === true;
    this.agentAuthService = agentAuthService;
    this.credentialStore = options.credentialStore || null;
    this.auditLogger = null;
  }

  setAgentAuthService(agentAuthService) {
    this.agentAuthService = agentAuthService;
  }

  setCredentialStore(credentialStore) {
    this.credentialStore = credentialStore;
  }

  setAuditLogger(auditLogger) {
    this.auditLogger = auditLogger;
  }

  isMultiAgentMode() {
    if (this.multiAgentOverride) return true;
    if (this.agentAuthService && typeof this.agentAuthService.isMultiAgentEnabled === 'function') {
      return this.agentAuthService.isMultiAgentEnabled();
    }
    return false;
  }

  // Backward-compatible single-agent accessors for legacy callers/tests
  get activeAgent() {
    return this._resolvePrimaryAgentRecord();
  }

  set activeAgent(value) {
    if (value === null || value === undefined) {
      this.agents.clear();
      this.primaryAgentId = null;
    } else if (value && value.agentId) {
      this.agents.set(String(value.agentId), value);
      this.primaryAgentId = String(value.agentId);
    }
  }

  get activeWsSession() {
    const primary = this._resolvePrimaryAgentRecord();
    if (primary && this.wsSessions.has(primary.agentId)) {
      return this.wsSessions.get(primary.agentId);
    }
    const first = this.wsSessions.values().next();
    return first.done ? null : first.value;
  }

  set activeWsSession(value) {
    if (value === null || value === undefined) {
      this.wsSessions.clear();
    } else if (value && value.agentId) {
      this.wsSessions.set(String(value.agentId), value);
    }
  }

  _resolvePrimaryAgentRecord() {
    if (this.primaryAgentId && this.agents.has(this.primaryAgentId)) {
      return this.agents.get(this.primaryAgentId);
    }
    for (const rec of this.agents.values()) {
      if (this._isAgentRecordOnline(rec)) return rec;
    }
    const first = this.agents.values().next();
    return first.done ? null : first.value;
  }

  _isAgentRecordOnline(rec) {
    if (!rec) return false;
    if (rec.state === 'REVOKED' || rec.state === 'OFFLINE') return false;
    if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(rec.agentId)) {
      return false;
    }
    const isStale = (Date.now() - rec.lastSeen) > HEARTBEAT_TIMEOUT_MS;
    return !isStale && rec.state === 'CONNECTED';
  }

  canAcceptAgentConnection(incomingId) {
    const targetId = String(incomingId);

    if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(targetId)) {
      return false;
    }

    if (this.isMultiAgentMode()) {
      // Multi-agent mode: distinct agentIds connect concurrently; same-agentId reconnects cleanly
      return true;
    }

    // Legacy single-slot anti-hijack mode
    for (const [id, session] of this.wsSessions.entries()) {
      if (id !== targetId && session) {
        return false;
      }
    }
    for (const [id, rec] of this.agents.entries()) {
      if (id !== targetId) {
        const isStale = (Date.now() - rec.lastSeen) > HEARTBEAT_TIMEOUT_MS;
        if (!isStale && rec.state === 'CONNECTED') {
          return false;
        }
      }
    }
    return true;
  }

  attachWebSocketSession({ agentId, connectionId, dispatchFn, closeFn }) {
    const incomingId = String(agentId);
    if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(incomingId)) {
      const err = new Error('Agent credentials have been revoked.');
      err.status = 403;
      err.code = 'AGENT_REVOKED';
      throw err;
    }

    if (!this.canAcceptAgentConnection(incomingId)) {
      const err = new Error('Another active agent session is already connected.');
      err.status = 409;
      err.code = 'AGENT_SLOT_OCCUPIED';
      throw err;
    }

    const previous = this.wsSessions.get(incomingId) || null;
    const session = {
      agentId: incomingId,
      connectionId,
      dispatchFn,
      closeFn,
      connectedAt: Date.now()
    };
    this.wsSessions.set(incomingId, session);

    if (previous && previous.connectionId !== connectionId && typeof previous.closeFn === 'function') {
      previous.closeFn(1000, 'Replaced by newer agent connection');
    }

    const rec = this.agents.get(incomingId);
    if (rec) {
      rec.lastSeen = Date.now();
      rec.state = 'CONNECTED';
    }
    if (!this.primaryAgentId) {
      this.primaryAgentId = incomingId;
    }

    return session;
  }

  detachWebSocketSession(connectionId, reason = '', agentId = null) {
    let matchedId = agentId ? String(agentId) : null;
    if (!matchedId) {
      for (const [id, session] of this.wsSessions.entries()) {
        if (session.connectionId === connectionId) {
          matchedId = id;
          break;
        }
      }
    }
    if (!matchedId) return false;

    const currentSession = this.wsSessions.get(matchedId);
    if (!currentSession || currentSession.connectionId !== connectionId) {
      return false;
    }

    this.wsSessions.delete(matchedId);

    const rec = this.agents.get(matchedId);
    if (rec && rec.state !== 'REVOKED') {
      const hasUsableHttpFallback = Boolean(rec.endpoint) && isLoopbackHttpAllowed();
      if (!hasUsableHttpFallback) {
        rec.state = 'OFFLINE';
        rec.disconnectedAt = new Date().toISOString();
        rec.disconnectReason = reason || 'WebSocket tunnel disconnected';
      }
    }

    return true;
  }

  getActiveWebSocketConnectionId(agentId = null) {
    if (agentId) {
      const session = this.wsSessions.get(String(agentId));
      return session ? session.connectionId : null;
    }
    const primary = this.activeWsSession;
    return primary ? primary.connectionId : null;
  }

  registerAgent(payload) {
    if (!payload || !payload.agentId || !payload.protocolVersion) {
      throw new Error('Invalid agent registration payload: agentId and protocolVersion required.');
    }

    const incomingId = String(payload.agentId);
    if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(incomingId)) {
      const err = new Error('Agent credentials have been revoked.');
      err.status = 403;
      err.code = 'AGENT_REVOKED';
      throw err;
    }

    if (!this.canAcceptAgentConnection(incomingId)) {
      const err = new Error('Another active agent session is already connected.');
      err.status = 409;
      err.code = 'AGENT_SLOT_OCCUPIED';
      throw err;
    }

    const normalizedEndpoint = (payload.endpoint !== undefined && payload.endpoint !== null && String(payload.endpoint).trim() !== '')
      ? validateAgentEndpoint(String(payload.endpoint))
      : null;

    const existing = this.agents.get(incomingId);
    const record = {
      agentId: incomingId,
      agentName: String(payload.agentName || existing?.agentName || 'Local Sentinel Agent'),
      agentVersion: String(payload.agentVersion || '2.0.0'),
      protocolVersion: String(payload.protocolVersion),
      platform: String(payload.platform || 'unknown'),
      arch: String(payload.arch || 'unknown'),
      nodeVersion: String(payload.nodeVersion || 'unknown'),
      capabilities: Array.isArray(payload.capabilities) ? payload.capabilities : [],
      machineInfo: payload.machineInfo || null,
      endpoint: normalizedEndpoint,
      capabilityHandler: typeof payload.capabilityHandler === 'function' ? payload.capabilityHandler : (existing?.capabilityHandler || null),
      registeredAt: existing?.registeredAt || new Date().toISOString(),
      lastSeen: Date.now(),
      state: 'CONNECTED'
    };

    this.agents.set(incomingId, record);
    if (!this.primaryAgentId || !this.agents.has(this.primaryAgentId)) {
      this.primaryAgentId = incomingId;
    }

    return {
      status: 'registered',
      gatewayVersion: '2.0.0',
      heartbeatIntervalMs: 5000,
      timestamp: new Date().toISOString()
    };
  }

  setCapabilityHandler(handler, agentId = null) {
    if (agentId) {
      const rec = this.agents.get(String(agentId));
      if (rec) rec.capabilityHandler = handler;
      return;
    }
    const target = this.activeAgent;
    if (target) {
      target.capabilityHandler = handler;
    }
  }

  revokeAgentSession(agentId, reason = 'Agent credentials revoked') {
    const targetId = String(agentId || '').trim();
    if (!targetId) return { status: 'not_found' };

    const session = this.wsSessions.get(targetId);
    if (session) {
      this.wsSessions.delete(targetId);
      if (typeof session.closeFn === 'function') {
        session.closeFn(1008, reason);
      }
    }

    const rec = this.agents.get(targetId);
    if (rec) {
      rec.state = 'REVOKED';
      rec.disconnectedAt = new Date().toISOString();
      rec.disconnectReason = reason;
      return { status: 'revoked', agentId: targetId };
    }

    return { status: 'revoked', agentId: targetId };
  }

  _resolveExecutionTarget(targetAgentId = null) {
    if (targetAgentId) {
      const cleanId = String(targetAgentId).trim();
      if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(cleanId)) {
        const err = new Error(`Target agent '${cleanId}' has been revoked.`);
        err.status = 403;
        err.code = 'AGENT_REVOKED';
        throw err;
      }

      const rec = this.agents.get(cleanId);
      if (!rec || !this._isAgentRecordOnline(rec)) {
        const err = new Error(`Target Sentinel Agent '${cleanId}' is unavailable or offline`);
        err.status = 409;
        err.code = 'TARGET_AGENT_UNAVAILABLE';
        throw err;
      }
      return rec;
    }

    const onlineAgents = Array.from(this.agents.values()).filter((rec) => this._isAgentRecordOnline(rec));
    if (onlineAgents.length === 0) {
      const err = new Error('Local Sentinel Agent is unavailable or offline');
      err.status = 409;
      err.code = 'AGENT_UNAVAILABLE';
      throw err;
    }
    if (onlineAgents.length > 1) {
      const err = new Error('Multiple Sentinel Agents are connected; explicit workspace agentId binding is required.');
      err.status = 409;
      err.code = 'AMBIGUOUS_TARGET_AGENT';
      throw err;
    }
    return onlineAgents[0];
  }

  async executeCapability(capability, params = {}, options = {}) {
    const targetHint = options?.targetAgentId || this.activeAgent?.agentId || 'none';
    const recordCap = (outcome, status, code, actorId = targetHint) => {
      if (this.auditLogger && typeof this.auditLogger.record === 'function') {
        this.auditLogger.record({
          event: 'capability.execute',
          actor: actorId,
          role: 'gateway',
          outcome,
          target: capability,
          status,
          detail: {
            workspaceRoot: params?.rootPath || null,
            relativePath: params?.relativePath || null,
            ...(options?.grant?.grantId ? { grantId: options.grant.grantId } : {}),
            ...(code ? { code } : {})
          }
        });
      }
    };

    try {
      const targetRec = this._resolveExecutionTarget(options?.targetAgentId || null);
      const result = await this._dispatchCapability(targetRec, capability, params, options);
      recordCap('success', 200, null, targetRec.agentId);
      return result;
    } catch (err) {
      recordCap('error', err.status || 500, err.code);
      throw err;
    }
  }

  async _dispatchCapability(targetAgent, capability, params = {}, options = {}) {
    const hasCap = targetAgent.capabilities.some((c) => {
      const id = typeof c === 'string' ? c : c?.id;
      const enabled = typeof c === 'object' ? c.enabled !== false : true;
      return id === capability && enabled;
    });

    if (!hasCap) {
      const err = new Error(`Capability '${capability}' is not registered or supported by agent '${targetAgent.agentId}'`);
      err.status = 400;
      err.code = 'CAPABILITY_NOT_SUPPORTED';
      throw err;
    }

    if (typeof targetAgent.capabilityHandler === 'function') {
      return await targetAgent.capabilityHandler(capability, params, options);
    }

    const wsSession = this.wsSessions.get(targetAgent.agentId);
    if (wsSession && typeof wsSession.dispatchFn === 'function') {
      return await wsSession.dispatchFn(capability, params, options);
    }

    if (targetAgent.endpoint && isLoopbackHttpAllowed()) {
      const validatedEndpoint = validateAgentEndpoint(targetAgent.endpoint);
      const bodyPayload = {
        agentId: targetAgent.agentId,
        capability,
        params
      };
      if (options && options.grant) {
        bodyPayload.grant = options.grant;
      }
      const bodyStr = JSON.stringify(bodyPayload);
      const headers = { 'Content-Type': 'application/json' };
      if (this.agentAuthService && this.agentAuthService.isConfigured()) {
        Object.assign(
          headers,
          this.agentAuthService.signGatewayRequest({
            agentId: targetAgent.agentId,
            method: 'POST',
            requestPath: '/api/capability/execute',
            rawBody: bodyStr
          })
        );
      }

      const effectiveTimeoutMs = options && options.timeoutMs
        ? Math.min(30000, Math.max(1000, Number(options.timeoutMs) || CAPABILITY_TIMEOUT_MS))
        : CAPABILITY_TIMEOUT_MS;
      let response;
      try {
        response = await fetch(`${validatedEndpoint}/api/capability/execute`, {
          method: 'POST',
          headers,
          body: bodyStr,
          redirect: 'error',
          signal: AbortSignal.timeout(effectiveTimeoutMs)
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

    const err = new Error(`Sentinel Agent '${targetAgent.agentId}' capability transport channel is unavailable`);
    err.status = 503;
    err.code = 'TRANSPORT_UNAVAILABLE';
    throw err;
  }

  processHeartbeat(payload) {
    const incomingId = payload?.agentId ? String(payload.agentId) : null;
    if (this.agents.size === 0 || !incomingId) {
      return { status: 'unregistered', message: 'Agent not registered' };
    }

    if (this.agentAuthService && typeof this.agentAuthService.isAgentRevoked === 'function' && this.agentAuthService.isAgentRevoked(incomingId)) {
      return { status: 'revoked', message: 'Agent credentials have been revoked' };
    }

    const rec = this.agents.get(incomingId);
    if (!rec) {
      // Single-slot legacy mismatch returns 'mismatch' (409 AGENT_ID_MISMATCH); multi-agent unregistered returns 'unregistered' (404)
      if (!this.isMultiAgentMode() && this.agents.size > 0) {
        return { status: 'mismatch', message: 'Agent ID mismatch' };
      }
      return { status: 'unregistered', message: 'Agent not registered' };
    }

    rec.lastSeen = Date.now();
    rec.state = payload.state === 'CONNECTED' ? 'CONNECTED' : payload.state || 'CONNECTED';
    rec.uptimeSeconds = payload.uptimeSeconds || 0;
    if (payload.machineInfo) {
      rec.machineInfo = payload.machineInfo;
    }

    return {
      status: 'acknowledged',
      timestamp: new Date().toISOString()
    };
  }

  disconnectAgent(agentId, reason = '') {
    const targetId = String(agentId || '');
    const stale = this.wsSessions.get(targetId);
    if (stale) {
      this.wsSessions.delete(targetId);
      if (typeof stale.closeFn === 'function') {
        stale.closeFn(1000, reason || 'Agent disconnected');
      }
    }
    const rec = this.agents.get(targetId);
    if (rec) {
      rec.state = 'OFFLINE';
      rec.disconnectedAt = new Date().toISOString();
      rec.disconnectReason = reason;
      return { status: 'disconnected', agentId: targetId };
    }
    return { status: 'not_found' };
  }

  _buildStatusForRecord(rec) {
    if (!rec) {
      return {
        connected: false,
        state: 'NOT_CONNECTED',
        agent: null,
        timestamp: new Date().toISOString()
      };
    }

    const isRevoked = rec.state === 'REVOKED' || Boolean(this.agentAuthService?.isAgentRevoked?.(rec.agentId));
    const isStale = (Date.now() - rec.lastSeen) > HEARTBEAT_TIMEOUT_MS;
    const currentState = isRevoked ? 'REVOKED' : (isStale ? 'OFFLINE' : rec.state);
    const isConnected = !isRevoked && !isStale && currentState === 'CONNECTED';

    const isWsActive = this.wsSessions.has(rec.agentId);
    const hasHttpFallback = Boolean(rec.endpoint) && isLoopbackHttpAllowed();
    const transport = isWsActive ? 'websocket' : (hasHttpFallback ? 'http-loopback' : 'none');

    return {
      connected: isConnected,
      state: currentState,
      transport,
      agent: {
        agentId: rec.agentId,
        agentName: rec.agentName,
        agentVersion: rec.agentVersion,
        protocolVersion: rec.protocolVersion,
        platform: rec.platform,
        arch: rec.arch,
        capabilitiesCount: rec.capabilities.length,
        registeredAt: rec.registeredAt,
        lastSeen: new Date(rec.lastSeen).toISOString(),
        uptimeSeconds: rec.uptimeSeconds || 0
      },
      timestamp: new Date().toISOString()
    };
  }

  getStatus(agentId = null) {
    if (agentId) {
      const targetId = String(agentId);
      const rec = this.agents.get(targetId);
      if (rec) {
        return this._buildStatusForRecord(rec);
      }
      const credRec = this.credentialStore ? this.credentialStore.getAgentRecord(targetId) : null;
      if (credRec) {
        return {
          connected: false,
          state: credRec.status === 'REVOKED' ? 'REVOKED' : 'OFFLINE',
          transport: 'none',
          agent: {
            agentId: credRec.agentId,
            agentName: credRec.agentName,
            agentVersion: null,
            protocolVersion: null,
            platform: null,
            arch: null,
            capabilitiesCount: 0,
            registeredAt: credRec.createdAt,
            lastSeen: null,
            uptimeSeconds: 0
          },
          timestamp: new Date().toISOString()
        };
      }
      return {
        connected: false,
        state: 'NOT_CONNECTED',
        agent: null,
        timestamp: new Date().toISOString()
      };
    }

    const primary = this.activeAgent;
    return this._buildStatusForRecord(primary);
  }

  listMachines() {
    const byId = new Map();

    if (this.credentialStore) {
      for (const credRec of this.credentialStore.listAgentRecords()) {
        byId.set(credRec.agentId, {
          agentId: credRec.agentId,
          agentName: credRec.agentName,
          enrolled: true,
          source: credRec.source,
          credentialStatus: credRec.status,
          keyFingerprint: credRec.keyFingerprint,
          connected: false,
          state: credRec.status === 'REVOKED' ? 'REVOKED' : 'OFFLINE',
          transport: 'none',
          platform: null,
          arch: null,
          capabilitiesCount: 0,
          lastSeen: null,
          uptimeSeconds: 0,
          machine: null
        });
      }
    }

    for (const [id, rec] of this.agents.entries()) {
      const status = this._buildStatusForRecord(rec);
      const existing = byId.get(id) || {};
      byId.set(id, {
        agentId: id,
        agentName: rec.agentName,
        enrolled: Boolean(existing.enrolled),
        source: existing.source || 'runtime',
        credentialStatus: existing.credentialStatus || (status.state === 'REVOKED' ? 'REVOKED' : 'ACTIVE'),
        keyFingerprint: existing.keyFingerprint || null,
        connected: status.connected,
        state: status.state,
        transport: status.transport,
        platform: rec.platform,
        arch: rec.arch,
        capabilitiesCount: rec.capabilities.length,
        lastSeen: status.agent.lastSeen,
        uptimeSeconds: status.agent.uptimeSeconds,
        machine: rec.machineInfo?.machine || null
      });
    }

    return Array.from(byId.values());
  }

  getMachineInfo(agentId = null) {
    const rec = agentId ? this.agents.get(String(agentId)) : this.activeAgent;
    if (!rec) {
      return {
        available: false,
        state: this.credentialStore && agentId && this.credentialStore.isRevoked(agentId) ? 'REVOKED' : 'NOT_CONNECTED',
        machine: null,
        message: 'Machine information unavailable: Local Sentinel Agent is not connected.',
        timestamp: new Date().toISOString()
      };
    }

    if (rec.state === 'REVOKED' || this.agentAuthService?.isAgentRevoked?.(rec.agentId)) {
      return {
        available: false,
        state: 'REVOKED',
        machine: null,
        message: 'Machine information unavailable: Local Sentinel Agent has been revoked.',
        timestamp: new Date().toISOString()
      };
    }

    const isStale = (Date.now() - rec.lastSeen) > HEARTBEAT_TIMEOUT_MS;
    if (isStale || rec.state === 'OFFLINE') {
      return {
        available: false,
        state: 'OFFLINE',
        machine: null,
        message: 'Machine information unavailable: Local Sentinel Agent is offline.',
        timestamp: new Date().toISOString()
      };
    }

    if (!rec.machineInfo) {
      return {
        available: false,
        state: rec.state,
        machine: null,
        message: 'Machine information pending collection.',
        timestamp: new Date().toISOString()
      };
    }

    return {
      available: true,
      state: 'CONNECTED',
      agent: {
        agentId: rec.agentId,
        agentVersion: rec.agentVersion
      },
      ...rec.machineInfo,
      timestamp: new Date().toISOString()
    };
  }
}

const agentRegistry = new GatewayAgentRegistry();

module.exports = {
  agentRegistry,
  GatewayAgentRegistry
};
