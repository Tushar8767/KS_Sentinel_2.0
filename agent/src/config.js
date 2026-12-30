/**
 * KS Sentinel 2.0 — Local Sentinel Agent Configuration
 * Module 3: Local Sentinel Agent
 */

const dotenv = require('dotenv');
const path = require('path');
const { parseAllowedRoots } = require('./filesystem/pathPolicy');

// Load .env from agent root if present
dotenv.config({ path: path.join(__dirname, '../.env') });

const rawSecret = (process.env.AGENT_SECRET || '').trim();
const agentSecret = rawSecret && rawSecret !== 'change_me_in_module_3' ? rawSecret : null;
const allowedWorkspaceRoots = parseAllowedRoots(process.env.ALLOWED_WORKSPACE_ROOTS);
const nodeEnv = process.env.NODE_ENV || 'development';

function resolveAgentRuntimeFlags(targetEnv = nodeEnv, options = {}) {
  const isProd = targetEnv === 'production';
  const rawAllowHttp = options.allowAgentHttpEndpoints ?? process.env.ALLOW_AGENT_HTTP_ENDPOINTS;
  const rawRequireWss = options.requireWss ?? process.env.REQUIRE_WSS;

  return {
    nodeEnv: targetEnv,
    // Production/Render uses authenticated WSS only and fails closed against HTTP fallback
    requireWss: isProd ? true : rawRequireWss === 'true',
    enableLocalCapabilityHttp: isProd ? false : (rawAllowHttp === 'false' || rawAllowHttp === false ? false : true)
  };
}

const runtimeFlags = resolveAgentRuntimeFlags(nodeEnv);

const config = {
  gatewayUrl: process.env.GATEWAY_URL || 'http://localhost:5000',
  agentId: process.env.AGENT_ID || 'sentinel-local-agent-01',
  agentName: process.env.AGENT_NAME || 'Local Sentinel Host Service',
  agentSecret,
  allowedWorkspaceRoots,
  snapshotRootDir: (process.env.AGENT_SNAPSHOT_DIR || '').trim() || undefined,
  heartbeatIntervalMs: Math.max(1000, parseInt(process.env.HEARTBEAT_INTERVAL_MS, 10) || 5000),
  wsReconnectBaseMs: Math.max(50, parseInt(process.env.WS_RECONNECT_BASE_MS, 10) || 1000),
  wsReconnectMaxMs: Math.max(500, parseInt(process.env.WS_RECONNECT_MAX_MS, 10) || 30000),
  gatewayCaCertPath: (process.env.GATEWAY_CA_CERT_PATH || '').trim() || null,
  enableWsTunnel: process.env.ENABLE_WS_TUNNEL !== 'false',
  ...runtimeFlags
};

module.exports = config;
module.exports.resolveAgentRuntimeFlags = resolveAgentRuntimeFlags;

