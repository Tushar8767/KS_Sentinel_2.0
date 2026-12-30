/**
 * KS Sentinel 2.0 — Local Sentinel Agent WebSocket Tunnel Client
 * Phase 1 / P1-1: Persistent Authenticated Reverse Capability Channel
 *
 * Maintains an outbound WebSocket connection (`wss://` in production) to
 * `/ws/agent` on the Secure Gateway using Phase 0 HMAC-SHA256 handshake auth,
 * validates incoming capability requests strictly against local CapabilityRegistry,
 * and dispatches read-only host capabilities via `executeFileCapability`.
 */

const fs = require('fs');
const WebSocket = require('ws');
const { AgentHmacAuth } = require('../security/hmacAuth');
const { GrantVerifier } = require('../security/grantVerifier');
const { executeFileCapability } = require('../filesystem/fileProvider');
const { executeGitCapability } = require('../git/gitProvider');
const { SystemProvider, executeSystemCapability } = require('../machine/systemProvider');
const { executeProjectCapability } = require('../project/projectHealthProvider');
const { executeSnapshotCapability } = require('../project/snapshotProvider');

const UUID_V4_OR_HEX_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_INBOUND_WS_BYTES = 256 * 1024;
const DEFAULT_RECONNECT_BASE_MS = 1000;
const DEFAULT_RECONNECT_MAX_MS = 30000;

function resolveWebSocketUrl(gatewayUrl, options = {}) {
  if (!gatewayUrl || typeof gatewayUrl !== 'string') {
    const err = new Error('GATEWAY_URL is required for WebSocket tunnel connection.');
    err.code = 'INVALID_GATEWAY_URL';
    throw err;
  }

  let parsed;
  try {
    parsed = new URL(gatewayUrl.trim().replace(/\/+$/, ''));
  } catch {
    const err = new Error('Invalid GATEWAY_URL for WebSocket tunnel connection.');
    err.code = 'INVALID_GATEWAY_URL';
    throw err;
  }

  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:';
  } else if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:';
  } else if (parsed.protocol !== 'wss:' && parsed.protocol !== 'ws:') {
    const err = new Error(`Unsupported Gateway URL protocol for WebSocket: ${parsed.protocol}`);
    err.code = 'INVALID_GATEWAY_URL';
    throw err;
  }

  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const requireWss = options.requireWss ?? (nodeEnv === 'production' || process.env.REQUIRE_WSS === 'true');
  if (requireWss && parsed.protocol !== 'wss:') {
    const err = new Error('Refusing insecure ws:// connection in production; configure HTTPS/WSS GATEWAY_URL.');
    err.code = 'WSS_REQUIRED';
    throw err;
  }

  const basePath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
  parsed.pathname = `${basePath}/ws/agent`;
  parsed.search = '';
  parsed.hash = '';
  return parsed.toString();
}

function buildWebSocketOptions({ headers, wsUrl, caCertPath = null }) {
  const parsed = new URL(wsUrl);
  const wsOptions = {
    headers,
    maxPayload: MAX_INBOUND_WS_BYTES,
    handshakeTimeout: 10000
  };

  if (parsed.protocol === 'wss:') {
    // Enforce strict TLS certificate verification (never disable rejectUnauthorized)
    wsOptions.rejectUnauthorized = true;
    if (caCertPath) {
      wsOptions.ca = fs.readFileSync(caCertPath, 'utf8');
    }
  }

  return wsOptions;
}

function calculateBackoffDelay(attempt, baseMs = DEFAULT_RECONNECT_BASE_MS, maxMs = DEFAULT_RECONNECT_MAX_MS, randomFn = Math.random) {
  const safeAttempt = Math.max(0, Number(attempt) || 0);
  const cap = Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
  const jitterFactor = 0.5 + (Math.max(0, Math.min(1, randomFn())) * 0.5);
  return Math.max(50, Math.floor(cap * jitterFactor));
}

function isPlainObject(val) {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

class AgentWsClient {
  constructor(config, identity, capabilities, options = {}) {
    this.gatewayUrl = config.gatewayUrl;
    this.nodeEnv = config.nodeEnv || 'development';
    this.requireWss = config.requireWss ?? (this.nodeEnv === 'production');
    this.caCertPath = config.gatewayCaCertPath || null;
    this.allowedRoots = config.allowedWorkspaceRoots;
    this.snapshotRootDir = config.snapshotRootDir;
    this.reconnectBaseMs = Math.max(50, Number(config.wsReconnectBaseMs) || DEFAULT_RECONNECT_BASE_MS);
    this.reconnectMaxMs = Math.max(this.reconnectBaseMs, Number(config.wsReconnectMaxMs) || DEFAULT_RECONNECT_MAX_MS);

    this.identity = identity;
    this.capabilities = capabilities;
    this.hmacAuth = new AgentHmacAuth(config.agentSecret);
    this.grantVerifier = options.grantVerifier || new GrantVerifier(config.agentSecret, {
      expectedAgentId: identity?.agentId
    });
    this.fileExecutor = options.fileExecutor || executeFileCapability;
    this.gitExecutor = options.gitExecutor || executeGitCapability;
    this.systemProvider = options.systemProvider || new SystemProvider({ identity });
    this.systemExecutor = options.systemExecutor || executeSystemCapability;
    this.capabilityExecutor = typeof options.capabilityExecutor === 'function' ? options.capabilityExecutor : null;
    this.onConnectedChange = typeof options.onConnectedChange === 'function' ? options.onConnectedChange : null;
    this.logger = options.logger || console;

    this.ws = null;
    this.connected = false;
    this.stopped = false;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
  }

  isConnected() {
    return Boolean(this.connected && this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  sendResponse(ws, payload) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify({
        type: 'capability.response',
        ...payload
      }));
    } catch {
      // Socket closed while sending response
    }
  }

  async handleMessage(ws, rawData) {
    const byteLen = Buffer.isBuffer(rawData)
      ? rawData.length
      : Buffer.byteLength(String(rawData || ''), 'utf8');
    if (byteLen > MAX_INBOUND_WS_BYTES) {
      return;
    }

    let msg;
    try {
      const text = Buffer.isBuffer(rawData) ? rawData.toString('utf8') : String(rawData);
      msg = JSON.parse(text);
    } catch {
      return;
    }

    if (!isPlainObject(msg) || msg.type !== 'capability.request') {
      return;
    }

    const { requestId, agentId, capability, params, grant } = msg;
    if (typeof requestId !== 'string' || !UUID_V4_OR_HEX_RE.test(requestId)) {
      return;
    }

    if (agentId !== this.identity.agentId) {
      return this.sendResponse(ws, {
        requestId,
        success: false,
        error: 'Payload agentId does not match this local agent',
        code: 403
      });
    }

    if (typeof capability !== 'string' || !capability || (params !== undefined && !isPlainObject(params))) {
      return this.sendResponse(ws, {
        requestId,
        success: false,
        error: 'Invalid capability request schema',
        code: 400
      });
    }

    if (!this.capabilities.hasCapability(capability)) {
      return this.sendResponse(ws, {
        requestId,
        success: false,
        error: `Capability not supported or enabled: ${capability}`,
        code: 400
      });
    }

    try {
      this.grantVerifier.assertGrantForCapability(capability, params || {}, grant);

      let result;
      if (capability.startsWith('workspace.snapshot.')) {
        result = await executeSnapshotCapability(capability, params || {}, {
          allowedRoots: this.allowedRoots,
          snapshotRootDir: this.snapshotRootDir
        });
      } else if (capability.startsWith('workspace.file.')) {
        result = await this.fileExecutor(capability, params || {}, {
          allowedRoots: this.allowedRoots
        });
      } else if (capability.startsWith('workspace.git.')) {
        result = await this.gitExecutor(capability, params || {}, {
          allowedRoots: this.allowedRoots
        });
      } else if (capability === 'machine.info.read' || capability.startsWith('system.')) {
        result = await this.systemExecutor(capability, params || {}, {
          identity: this.identity,
          systemProvider: this.systemProvider
        });
      } else if (capability.startsWith('project.')) {
        result = await executeProjectCapability(capability, params || {}, {
          allowedRoots: this.allowedRoots
        });
      } else if (this.capabilityExecutor) {
        result = await this.capabilityExecutor(capability, params || {});
      } else {
        return this.sendResponse(ws, {
          requestId,
          success: false,
          error: `Capability not supported or enabled: ${capability}`,
          code: 400
        });
      }

      this.sendResponse(ws, {
        requestId,
        success: true,
        data: result
      });
    } catch (err) {
      const rawStatus = Number(err && (err.status || err.statusCode));
      const safeCode = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;
      this.sendResponse(ws, {
        requestId,
        success: false,
        error: err && err.message ? err.message : 'Capability execution failed',
        code: safeCode
      });
    }
  }

  scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;

    const delay = calculateBackoffDelay(this.reconnectAttempt, this.reconnectBaseMs, this.reconnectMaxMs);
    this.reconnectAttempt += 1;

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.stopped) {
        this.connect().catch(() => {});
      }
    }, delay);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  connect() {
    if (this.stopped) {
      return Promise.resolve(false);
    }
    if (!this.hmacAuth.isConfigured()) {
      return Promise.resolve(false);
    }

    let wsUrl;
    try {
      wsUrl = resolveWebSocketUrl(this.gatewayUrl, {
        nodeEnv: this.nodeEnv,
        requireWss: this.requireWss
      });
    } catch (err) {
      if (this.logger && typeof this.logger.error === 'function') {
        this.logger.error(`[AGENT WS] Refusing WebSocket connection: ${err.message}`);
      }
      return Promise.resolve(false);
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return Promise.resolve(this.ws.readyState === WebSocket.OPEN);
    }

    const requestPath = new URL(wsUrl).pathname;
    const headers = this.hmacAuth.signAgentRequest({
      agentId: this.identity.agentId,
      method: 'GET',
      requestPath,
      rawBody: ''
    });

    const wsOptions = buildWebSocketOptions({
      headers,
      wsUrl,
      caCertPath: this.caCertPath
    });

    return new Promise((resolve) => {
      let settled = false;
      const ws = new WebSocket(wsUrl, wsOptions);
      this.ws = ws;

      const settleOnce = (ok) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      ws.on('open', () => {
        if (this.ws !== ws || this.stopped) {
          ws.close(1000, 'Stale or stopping client');
          return settleOnce(false);
        }
        this.connected = true;
        this.reconnectAttempt = 0;
        if (this.onConnectedChange) {
          this.onConnectedChange(true);
        }
        settleOnce(true);
      });

      ws.on('message', (rawData) => {
        if (this.ws !== ws || this.stopped) return;
        this.handleMessage(ws, rawData).catch(() => {});
      });

      ws.on('close', () => {
        const wasCurrent = this.ws === ws;
        if (wasCurrent) {
          const wasConnected = this.connected;
          this.ws = null;
          this.connected = false;
          if (wasConnected && this.onConnectedChange) {
            this.onConnectedChange(false);
          }
          if (!this.stopped) {
            this.scheduleReconnect();
          }
        }
        settleOnce(false);
      });

      ws.on('error', () => {
        if (this.ws === ws) {
          this.connected = false;
        }
        settleOnce(false);
      });
    });
  }

  async stop() {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const activeWs = this.ws;
    this.ws = null;
    this.connected = false;
    this.hmacAuth.destroy();
    this.grantVerifier.destroy();

    if (!activeWs) return;

    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };

      if (activeWs.readyState === WebSocket.CLOSED) {
        return finish();
      }

      const forceTimer = setTimeout(() => {
        try {
          activeWs.terminate();
        } catch {
          // Ignore terminate error
        }
        finish();
      }, 400);
      if (typeof forceTimer.unref === 'function') {
        forceTimer.unref();
      }

      activeWs.once('close', () => {
        clearTimeout(forceTimer);
        finish();
      });

      try {
        if (activeWs.readyState === WebSocket.OPEN) {
          activeWs.close(1000, 'Agent stopping');
        } else {
          activeWs.terminate();
        }
      } catch {
        clearTimeout(forceTimer);
        finish();
      }
    });
  }
}

module.exports = {
  AgentWsClient,
  resolveWebSocketUrl,
  buildWebSocketOptions,
  calculateBackoffDelay,
  MAX_INBOUND_WS_BYTES
};
