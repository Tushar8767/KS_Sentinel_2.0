/**
 * KS Sentinel 2.0 — Sensitive File Access Policy
 * Phase 0 / SEC-FILE-01
 *
 * Blocks accidental exposure of .env files, private keys, credential configs,
 * .git internals, and system secret files while preserving ordinary project files.
 */

const path = require('path');

const SAFE_ENV_TEMPLATES = new Set([
  '.env.example',
  '.env.sample',
  '.env.template'
]);

const BLOCKED_SEGMENTS = new Set([
  '.git',
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.docker',
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.htpasswd',
  '.pgpass',
  '.my.cnf',
  '.envrc',
  'credentials.json',
  'secrets.json',
  'secrets.yml',
  'secrets.yaml'
]);

const BLOCKED_EXTENSIONS = new Set([
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.jks',
  '.keystore',
  '.ppk',
  '.kdbx',
  '.ovpn'
]);

const PRIVATE_KEY_NAMES_RE = /^(id_rsa|id_ed25519|id_ecdsa|id_dsa)$/i;
const CREDENTIAL_FILE_RE = /^(service-account.*\.json|.*credentials.*\.json|.*secret.*\.json|.*secrets?\.(yml|yaml))$/i;

function isSensitiveSegment(segment) {
  if (!segment) return false;
  const lower = segment.toLowerCase();

  if (BLOCKED_SEGMENTS.has(lower)) {
    return true;
  }

  // Block .env, .env.*, and *.env except explicit example/template files
  if ((lower === '.env' || lower.startsWith('.env.') || lower.endsWith('.env')) && !SAFE_ENV_TEMPLATES.has(lower)) {
    return true;
  }

  const ext = path.extname(lower);
  if (BLOCKED_EXTENSIONS.has(ext)) {
    return true;
  }

  if (PRIVATE_KEY_NAMES_RE.test(lower)) {
    return true;
  }

  if (CREDENTIAL_FILE_RE.test(lower)) {
    return true;
  }

  return false;
}

function isSensitiveRelativePath(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return false;
  const normalized = relativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized === '.') return false;

  const segments = normalized.split('/').filter(Boolean);
  return segments.some((seg) => isSensitiveSegment(seg));
}

function assertNotSensitivePath(relativePath) {
  if (isSensitiveRelativePath(relativePath)) {
    const err = new Error('Access denied: Sensitive configuration, credential, key, or VCS internals cannot be accessed');
    err.status = 403;
    err.code = 'SENSITIVE_FILE_BLOCKED';
    throw err;
  }
}

module.exports = {
  SAFE_ENV_TEMPLATES,
  isSensitiveRelativePath,
  assertNotSensitivePath
};
