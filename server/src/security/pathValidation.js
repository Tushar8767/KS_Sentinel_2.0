/**
 * KS Sentinel 2.0 — Gateway Path Boundary Validation (Pure Path Helpers)
 * Phase 0 / SEC-PATH-01
 *
 * Strictly uses Node.js 'path' only (zero 'fs' or 'child_process' imports)
 * to preserve Gateway isolation from the host filesystem.
 */

const path = require('path');

function isWindowsPathStyle(p) {
  return /^[A-Za-z]:[\\/]/.test(p) || p.includes('\\');
}

function getPathApi(samplePath) {
  return isWindowsPathStyle(samplePath) ? path.win32 : path;
}

function validateGatewayRootPath(rootPath) {
  if (!rootPath || typeof rootPath !== 'string') return '';
  const trimmed = rootPath.trim();
  if (!trimmed) return '';

  if (trimmed.includes('..') || /%(2e|2f|5c|25)/i.test(trimmed)) {
    throw new Error('Invalid rootPath: Relative directory traversal (..) is not permitted.');
  }
  if (/[\x00\r\n\t;|&$`><"]/.test(trimmed)) {
    throw new Error('Invalid rootPath: Contains invalid or prohibited characters.');
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    throw new Error('Invalid rootPath: UNC network paths are prohibited.');
  }

  const pApi = getPathApi(trimmed);
  if (!pApi.isAbsolute(trimmed)) {
    throw new Error('Invalid rootPath: Must be an absolute directory path.');
  }

  const normalized = pApi.resolve(trimmed);
  const parsed = pApi.parse(normalized);
  if (normalized.toLowerCase() === parsed.root.toLowerCase()) {
    throw new Error('Invalid rootPath: Filesystem drive roots are prohibited.');
  }

  const afterRoot = normalized.slice(parsed.root.length);
  if (afterRoot.includes(':')) {
    throw new Error('Invalid rootPath: Invalid colon or alternate data stream syntax.');
  }

  return normalized;
}

function isGatewayPathWithinRoot(targetPath, rootPath) {
  if (!targetPath || !rootPath) return false;
  const pApi = isWindowsPathStyle(rootPath) || isWindowsPathStyle(targetPath) ? path.win32 : path;
  const target = pApi.resolve(targetPath).toLowerCase();
  const root = pApi.resolve(rootPath).toLowerCase();
  if (target === root) return true;
  const prefix = root.endsWith(pApi.sep) ? root : root + pApi.sep;
  return target.startsWith(prefix);
}

module.exports = {
  validateGatewayRootPath,
  isGatewayPathWithinRoot
};
