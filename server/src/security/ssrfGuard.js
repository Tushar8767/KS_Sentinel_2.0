/**
 * KS Sentinel 2.0 — Gateway SSRF Protection Guard
 * Phase 0 / SEC-SSRF-01
 *
 * Strictly validates Agent capability HTTP endpoints so the Gateway cannot
 * be tricked into issuing requests to cloud metadata services, private/LAN IPs,
 * arbitrary external hosts, or privileged local ports.
 */

const ALLOWED_LOOPBACK_HOSTS = new Set([
  '127.0.0.1',
  '::1',
  '[::1]',
  'localhost'
]);

function isLoopbackHttpAllowed(options = {}) {
  const flag = options.allowAgentHttpEndpoints ?? process.env.ALLOW_AGENT_HTTP_ENDPOINTS;
  if (flag === 'false' || flag === false) return false;
  if (flag === 'true' || flag === true) return true;
  const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  return nodeEnv !== 'production';
}

function validateAgentEndpoint(rawEndpoint, options = {}) {
  if (!rawEndpoint || typeof rawEndpoint !== 'string' || !rawEndpoint.trim()) {
    const err = new Error('Invalid agent endpoint: must be a non-empty URL string');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  if (!isLoopbackHttpAllowed(options)) {
    const err = new Error('HTTP agent endpoints are disabled in this environment');
    err.status = 400;
    err.code = 'AGENT_HTTP_DISABLED';
    throw err;
  }

  let parsed;
  try {
    parsed = new URL(rawEndpoint.trim());
  } catch {
    const err = new Error('Invalid agent endpoint: malformed URL');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    const err = new Error('Invalid agent endpoint: only http/https protocols are permitted');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  if (parsed.username || parsed.password) {
    const err = new Error('Invalid agent endpoint: embedded credentials are prohibited');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  if (parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) {
    const err = new Error('Invalid agent endpoint: path, query, and fragment components are prohibited');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_LOOPBACK_HOSTS.has(host)) {
    const err = new Error('Invalid agent endpoint: only loopback hosts (127.0.0.1, ::1, localhost) are permitted');
    err.status = 400;
    err.code = 'SSRF_ENDPOINT_BLOCKED';
    throw err;
  }

  if (!parsed.port) {
    const err = new Error('Invalid agent endpoint: explicit non-privileged port (1024-65535) is required');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  const port = Number(parsed.port);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    const err = new Error('Invalid agent endpoint: port must be between 1024 and 65535');
    err.status = 400;
    err.code = 'INVALID_AGENT_ENDPOINT';
    throw err;
  }

  const gatewayPort = Number(options.gatewayPort ?? process.env.PORT);
  if (Number.isInteger(gatewayPort) && gatewayPort > 0 && port === gatewayPort) {
    const err = new Error('Invalid agent endpoint: cannot target Gateway listening port');
    err.status = 400;
    err.code = 'SSRF_ENDPOINT_BLOCKED';
    throw err;
  }

  return `${parsed.protocol}//${parsed.host}`;
}

module.exports = {
  isLoopbackHttpAllowed,
  validateAgentEndpoint
};
