/**
 * KS Sentinel 2.0 — Gateway Agent WebSocket Tunnel Server
 * Phase 1 / P1-1: Authenticated Outbound Agent Reverse Channel
 *
 * Accepts authenticated Agent WebSocket upgrades on `/ws/agent`, enforces
 * Phase 0 HMAC-SHA256 verification and production TLS requirements before
 * upgrading, tracks per-connection identity against stale socket races,
 * monitors liveness via ping/pong, and multiplexes capability requests
 * via cryptographically unpredictable request IDs.
 */

const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { z } = require('zod');

const WS_AGENT_PATH = '/ws/agent';
const DEFAULT_WS_MAX_PAYLOAD_BYTES = 3 * 1024 * 1024; // Accommodates 2 MB file previews + JSON framing
const DEFAULT_OUTBOUND_MAX_BYTES = 256 * 1024;
const DEFAULT_CAPABILITY_TIMEOUT_MS = 10000;
const DEFAULT_PING_INTERVAL_MS = 15000;
const DEFAULT_MAX_PENDING_REQUESTS = 64;

const wsCapabilityResponseSchema = z.object({
  type: z.literal('capability.response'),
  requestId: z.string().uuid(),
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().max(1000).optional(),
  code: z.number().int().min(400).max(599).optional()
}).strict();

function writeHttpReject(socket, statusCode, reason, payload = null) {
  if (!socket || socket.destroyed || !socket.writable) return;
  const body = payload ? JSON.stringify(payload) : '';
  const headers = [
    `HTTP/1.1 ${statusCode} ${reason}`,
    'Connection: close'
  ];
  if (body) {
    headers.push('Content-Type: application/json');
    headers.push(`Content-Length: ${Buffer.byteLength(body)}`);
  }
  socket.write(`${headers.join('\r\n')}\r\n\r\n${body}`);
  socket.destroy();
}

function isRequestEncryptedOrTrustedHttps(req, trustProxyFn) {
  if (req && req.socket && req.socket.encrypted) {
    return true;
  }
  if (typeof trustProxyFn === 'function' && trustProxyFn(req?.socket?.remoteAddress, 0)) {
    const rawProto = req?.headers?.['x-forwarded-proto'];
    if (typeof rawProto === 'string') {
      const firstProto = rawProto.split(',')[0].trim().toLowerCase();
      return firstProto === 'https';
    }
  }
  return false;
}

function attachAgentWebSocketServer(httpServer, options = {}) {
  const {
    agentRegistry,
    agentAuthService,
    auditLogger = null,
    trustProxyFn = null,
    nodeEnv = process.env.NODE_ENV || 'development',
    requireWssInProduction = true,
    maxPayloadBytes = DEFAULT_WS_MAX_PAYLOAD_BYTES,
    outboundMaxBytes = DEFAULT_OUTBOUND_MAX_BYTES,
    capabilityTimeoutMs = Math.max(200, Number(options.capabilityTimeoutMs ?? process.env.CAPABILITY_TIMEOUT_MS) || DEFAULT_CAPABILITY_TIMEOUT_MS),
    pingIntervalMs = Math.max(200, Number(options.pingIntervalMs ?? process.env.WS_PING_INTERVAL_MS) || DEFAULT_PING_INTERVAL_MS),
    maxPendingRequests = Math.max(1, Number(options.maxPendingRequests ?? process.env.WS_MAX_PENDING_REQUESTS) || DEFAULT_MAX_PENDING_REQUESTS)
  } = options;

  if (!agentRegistry || !agentAuthService) {
    throw new Error('attachAgentWebSocketServer requires agentRegistry and agentAuthService.');
  }

  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: maxPayloadBytes
  });

  function recordAudit(entry) {
    if (auditLogger && typeof auditLogger.record === 'function') {
      auditLogger.record(entry);
    }
  }

  // Map<requestId, { resolve, reject, timer, connectionId, agentId }>
  const pendingRequests = new Map();
  let shuttingDown = false;

  function rejectPendingForConnection(connectionId, message, status = 502, code = 'AGENT_DISCONNECTED') {
    for (const [requestId, entry] of pendingRequests.entries()) {
      if (entry.connectionId === connectionId) {
        pendingRequests.delete(requestId);
        clearTimeout(entry.timer);
        const err = new Error(message);
        err.status = status;
        err.code = code;
        entry.reject(err);
      }
    }
  }

  function dispatchCapability(ws, connectionId, agentId, capability, params = {}, options = {}) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== ws.OPEN) {
        const err = new Error('Agent WebSocket transport is unavailable');
        err.status = 503;
        err.code = 'TRANSPORT_UNAVAILABLE';
        return reject(err);
      }

      if (pendingRequests.size >= maxPendingRequests) {
        const err = new Error('Agent WebSocket channel busy: too many concurrent capability requests');
        err.status = 503;
        err.code = 'AGENT_BUSY';
        return reject(err);
      }

      const requestId = crypto.randomUUID();
      const envelope = {
        type: 'capability.request',
        requestId,
        agentId,
        capability,
        params
      };
      if (options && options.grant) {
        envelope.grant = options.grant;
      }
      const messageStr = JSON.stringify(envelope);

      if (Buffer.byteLength(messageStr, 'utf8') > outboundMaxBytes) {
        const err = new Error('Capability request payload exceeds maximum allowed WebSocket frame size');
        err.status = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        return reject(err);
      }

      const effectiveTimeoutMs = options && options.timeoutMs
        ? Math.min(30000, Math.max(1000, Number(options.timeoutMs) || capabilityTimeoutMs))
        : capabilityTimeoutMs;

      const timer = setTimeout(() => {
        if (pendingRequests.has(requestId)) {
          pendingRequests.delete(requestId);
          const timeoutErr = new Error('Agent capability request timed out over WebSocket');
          timeoutErr.status = 504;
          timeoutErr.code = 'AGENT_TIMEOUT';
          reject(timeoutErr);
        }
      }, effectiveTimeoutMs);
      if (typeof timer.unref === 'function') {
        timer.unref();
      }

      pendingRequests.set(requestId, {
        resolve,
        reject,
        timer,
        connectionId,
        agentId
      });

      try {
        ws.send(messageStr, (sendErr) => {
          if (sendErr && pendingRequests.has(requestId)) {
            pendingRequests.delete(requestId);
            clearTimeout(timer);
            const err = new Error('Failed to transmit capability request over WebSocket');
            err.status = 502;
            err.code = 'AGENT_SEND_FAILED';
            reject(err);
          }
        });
      } catch {
        if (pendingRequests.has(requestId)) {
          pendingRequests.delete(requestId);
          clearTimeout(timer);
          const err = new Error('Failed to transmit capability request over WebSocket');
          err.status = 502;
          err.code = 'AGENT_SEND_FAILED';
          reject(err);
        }
      }
    });
  }

  function handleUpgrade(req, socket, head) {
    if (shuttingDown) {
      return writeHttpReject(socket, 503, 'Service Unavailable', {
        error: 'Gateway Shutting Down',
        code: 'GATEWAY_SHUTTING_DOWN'
      });
    }

    const requestPath = (req.url || '').split('?')[0];
    if (requestPath !== WS_AGENT_PATH) {
      return writeHttpReject(socket, 404, 'Not Found', {
        error: 'WebSocket endpoint not found',
        code: 'WS_NOT_FOUND'
      });
    }

    if (nodeEnv === 'production' && requireWssInProduction && !isRequestEncryptedOrTrustedHttps(req, trustProxyFn)) {
      recordAudit({
        event: 'agent.ws.rejected',
        actor: 'agent',
        role: 'agent',
        outcome: 'denied',
        target: WS_AGENT_PATH,
        status: 426,
        detail: { code: 'WSS_REQUIRED' }
      });
      return writeHttpReject(socket, 426, 'Upgrade Required', {
        error: 'WSS Required',
        code: 'WSS_REQUIRED',
        message: 'Encrypted WSS transport is required in production.'
      });
    }

    const authResult = agentAuthService.verifyAgentRequest({
      headers: req.headers,
      method: 'GET',
      originalUrl: WS_AGENT_PATH,
      url: WS_AGENT_PATH,
      rawBody: Buffer.alloc(0)
    });

    if (!authResult.ok) {
      recordAudit({
        event: 'agent.ws.rejected',
        actor: req.headers?.['x-agent-id'] || 'agent',
        role: 'agent',
        outcome: 'denied',
        target: WS_AGENT_PATH,
        status: authResult.status,
        detail: { code: authResult.code }
      });
      return writeHttpReject(socket, authResult.status, 'Unauthorized', {
        error: 'Agent Authentication Failed',
        code: authResult.code,
        message: authResult.message
      });
    }

    if (agentAuthService.isAgentRevoked && agentAuthService.isAgentRevoked(authResult.agentId)) {
      recordAudit({
        event: 'agent.ws.rejected',
        actor: authResult.agentId,
        role: 'agent',
        outcome: 'denied',
        target: WS_AGENT_PATH,
        status: 403,
        detail: { code: 'AGENT_REVOKED' }
      });
      return writeHttpReject(socket, 403, 'Forbidden', {
        error: 'Agent Revoked',
        code: 'AGENT_REVOKED',
        message: 'Agent credentials have been revoked.'
      });
    }

    if (!agentRegistry.canAcceptAgentConnection(authResult.agentId)) {
      recordAudit({
        event: 'agent.ws.rejected',
        actor: authResult.agentId,
        role: 'agent',
        outcome: 'denied',
        target: WS_AGENT_PATH,
        status: 409,
        detail: { code: 'AGENT_SLOT_OCCUPIED' }
      });
      return writeHttpReject(socket, 409, 'Conflict', {
        error: 'Agent Slot Occupied',
        code: 'AGENT_SLOT_OCCUPIED',
        message: 'Another active agent session is already connected.'
      });
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, authResult.agentId);
    });
  }

  wss.on('connection', (ws, _req, agentId) => {
    const connectionId = crypto.randomUUID();
    ws.agentId = agentId;
    ws.connectionId = connectionId;
    ws.isAlive = true;

    try {
      agentRegistry.attachWebSocketSession({
        agentId,
        connectionId,
        dispatchFn: (capability, params, dispatchOptions) =>
          dispatchCapability(ws, connectionId, agentId, capability, params, dispatchOptions),
        closeFn: (code = 1000, reason = 'Replaced') => {
          try {
            if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
              ws.close(code, reason);
            } else {
              ws.terminate();
            }
          } catch {
            // Ignore close failure
          }
        }
      });
    } catch {
      ws.close(1008, 'Agent slot occupied');
      return;
    }

    recordAudit({
      event: 'agent.ws.connected',
      actor: agentId,
      role: 'agent',
      outcome: 'success',
      target: WS_AGENT_PATH,
      status: 101,
      detail: { connectionId }
    });

    ws.on('pong', () => {
      if (agentRegistry.getActiveWebSocketConnectionId(agentId) !== connectionId) return;
      ws.isAlive = true;
    });

    ws.on('message', (rawData) => {
      if (agentRegistry.getActiveWebSocketConnectionId(agentId) !== connectionId) return;

      let parsedJson;
      try {
        const text = Buffer.isBuffer(rawData) ? rawData.toString('utf8') : String(rawData);
        parsedJson = JSON.parse(text);
      } catch {
        return;
      }

      const validated = wsCapabilityResponseSchema.safeParse(parsedJson);
      if (!validated.success) {
        return;
      }

      const payload = validated.data;
      const entry = pendingRequests.get(payload.requestId);
      if (!entry || entry.connectionId !== connectionId || entry.agentId !== agentId) {
        return;
      }

      pendingRequests.delete(payload.requestId);
      clearTimeout(entry.timer);

      if (payload.success) {
        entry.resolve(payload.data);
      } else {
        const err = new Error(payload.error || 'Agent capability execution failed over WebSocket');
        err.status = payload.code || 502;
        entry.reject(err);
      }
    });

    let cleanedUp = false;
    const cleanupConnection = (reason) => {
      if (cleanedUp) return;
      cleanedUp = true;
      rejectPendingForConnection(connectionId, 'Agent WebSocket connection closed', 502, 'AGENT_DISCONNECTED');
      agentRegistry.detachWebSocketSession(connectionId, reason, agentId);
      recordAudit({
        event: 'agent.ws.disconnected',
        actor: agentId,
        role: 'agent',
        outcome: 'info',
        target: WS_AGENT_PATH,
        status: 200,
        detail: { connectionId, reason }
      });
    };

    ws.on('close', (code) => {
      cleanupConnection(`WebSocket closed (${code})`);
    });

    ws.on('error', () => {
      cleanupConnection('WebSocket transport error');
    });
  });

  const pingTimer = setInterval(() => {
    for (const client of wss.clients) {
      const activeConnId = agentRegistry.getActiveWebSocketConnectionId(client.agentId);
      if (!activeConnId || activeConnId !== client.connectionId) {
        client.terminate();
        continue;
      }
      if (client.isAlive === false) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      try {
        client.ping();
      } catch {
        client.terminate();
      }
    }
  }, pingIntervalMs);
  if (typeof pingTimer.unref === 'function') {
    pingTimer.unref();
  }

  httpServer.on('upgrade', handleUpgrade);

  function close() {
    shuttingDown = true;
    clearInterval(pingTimer);
    httpServer.removeListener('upgrade', handleUpgrade);

    for (const [requestId, entry] of pendingRequests.entries()) {
      pendingRequests.delete(requestId);
      clearTimeout(entry.timer);
      const err = new Error('Gateway shutting down');
      err.status = 503;
      err.code = 'GATEWAY_SHUTTING_DOWN';
      entry.reject(err);
    }

    for (const client of wss.clients) {
      try {
        if (client.readyState === client.OPEN) {
          client.close(1001, 'Gateway shutting down');
        } else {
          client.terminate();
        }
      } catch {
        // Ignore close errors
      }
    }

    return new Promise((resolve) => {
      wss.close(() => resolve());
    });
  }

  return {
    wss,
    close,
    getPendingCount: () => pendingRequests.size
  };
}

module.exports = {
  WS_AGENT_PATH,
  attachAgentWebSocketServer,
  isRequestEncryptedOrTrustedHttps
};
