/**
 * KS Sentinel 2.0 — Host-Enforced Workspace Path Policy
 * Phase 0 / SEC-PATH-01 & SEC-PATH-02
 *
 * Enforces ALLOWED_WORKSPACE_ROOTS independently on the Local Sentinel Agent,
 * validates canonical realpaths, and blocks drive roots, UNC paths, NTFS ADS,
 * and Windows reserved device segments.
 */

const fs = require('fs');
const path = require('path');

const WINDOWS_RESERVED_SEGMENT_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function isFilesystemRoot(resolvedPath) {
  const parsed = path.parse(resolvedPath);
  return resolvedPath.toLowerCase() === parsed.root.toLowerCase();
}

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isPathWithinRoot(targetPath, rootPath) {
  if (!targetPath || !rootPath) return false;
  const target = normalizeForCompare(targetPath);
  const root = normalizeForCompare(rootPath);
  if (target === root) return true;
  const prefix = root.endsWith(path.sep) ? root : root + path.sep;
  return target.startsWith(prefix);
}

function hasWindowsReservedOrAdsSegment(relativePath) {
  if (!relativePath || typeof relativePath !== 'string') return false;
  if (relativePath.includes(':')) return true;
  if (process.platform !== 'win32') return false;

  const segments = relativePath.split(/[\\/]+/).filter(Boolean);
  return segments.some((seg) => WINDOWS_RESERVED_SEGMENT_RE.test(seg));
}

function splitAllowedRootsRaw(rawValue) {
  if (Array.isArray(rawValue)) return rawValue;
  if (typeof rawValue !== 'string') return [];

  const trimmed = rawValue.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  const splitter = process.platform === 'win32' ? /;+/ : /[;:]+/;
  return trimmed.split(splitter);
}

function parseAllowedRoots(rawValue) {
  const candidates = splitAllowedRootsRaw(rawValue);
  const canonicalRoots = [];
  const seen = new Set();

  for (const rawEntry of candidates) {
    if (typeof rawEntry !== 'string') continue;
    const entry = rawEntry.trim();
    if (!entry || entry.includes('\0')) continue;
    if (entry.startsWith('\\\\') || entry.startsWith('//')) continue;
    if (!path.isAbsolute(entry)) continue;

    const resolved = path.resolve(entry);
    if (isFilesystemRoot(resolved)) continue;

    try {
      const real = fs.realpathSync(resolved);
      if (isFilesystemRoot(real)) continue;
      const stat = fs.statSync(real);
      if (!stat.isDirectory()) continue;

      const key = normalizeForCompare(real);
      if (!seen.has(key)) {
        seen.add(key);
        canonicalRoots.push(real);
      }
    } catch {
      // Skip non-existent or inaccessible configured roots
    }
  }

  return canonicalRoots;
}

function validateRootPathSyntax(rootPath, allowedRoots) {
  if (!rootPath || typeof rootPath !== 'string' || !rootPath.trim()) {
    const err = new Error('Authorized rootPath is required and must be a valid directory path');
    err.status = 400;
    throw err;
  }

  const trimmed = rootPath.trim();
  if (trimmed.includes('\0')) {
    const err = new Error('Invalid rootPath: null byte detected');
    err.status = 400;
    throw err;
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    const err = new Error('Access denied: UNC paths are prohibited');
    err.status = 403;
    throw err;
  }
  if (trimmed.includes('..') || /%(2e|2f|5c|25)/i.test(trimmed)) {
    const err = new Error('Access denied: Traversal sequence detected in rootPath');
    err.status = 403;
    throw err;
  }
  if (!path.isAbsolute(trimmed)) {
    const err = new Error('Access denied: rootPath must be an absolute directory path');
    err.status = 403;
    throw err;
  }

  const resolved = path.resolve(trimmed);
  const parsed = path.parse(resolved);
  if (isFilesystemRoot(resolved)) {
    const err = new Error('Access denied: Filesystem drive roots are prohibited');
    err.status = 403;
    throw err;
  }
  if (resolved.slice(parsed.root.length).includes(':')) {
    const err = new Error('Access denied: Alternate data stream syntax is prohibited');
    err.status = 403;
    throw err;
  }

  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) {
    const err = new Error('Access denied: Agent ALLOWED_WORKSPACE_ROOTS is not configured');
    err.status = 403;
    err.code = 'WORKSPACE_ROOTS_NOT_CONFIGURED';
    throw err;
  }

  return resolved;
}

function verifyCanonicalRoot(realRoot, stat, allowedRoots) {
  if (!stat.isDirectory()) {
    const err = new Error('Workspace rootPath is not a directory');
    err.status = 400;
    throw err;
  }

  const permitted = allowedRoots.some((allowed) => isPathWithinRoot(realRoot, allowed));
  if (!permitted) {
    const err = new Error('Access denied: Workspace rootPath is outside ALLOWED_WORKSPACE_ROOTS');
    err.status = 403;
    err.code = 'WORKSPACE_ROOT_NOT_ALLOWED';
    throw err;
  }

  return realRoot;
}

function mapRealpathRootError(fsErr) {
  if (fsErr && fsErr.code === 'ENOENT') {
    const err = new Error('Workspace rootPath directory does not exist on host');
    err.status = 404;
    return err;
  }
  const err = new Error('Access denied: Workspace rootPath cannot be resolved safely');
  err.status = 403;
  return err;
}

function assertRootPathAllowed(rootPath, allowedRoots) {
  const resolved = validateRootPathSyntax(rootPath, allowedRoots);

  let realRoot;
  try {
    realRoot = fs.realpathSync(resolved);
  } catch (fsErr) {
    throw mapRealpathRootError(fsErr);
  }

  if (isFilesystemRoot(realRoot)) {
    const err = new Error('Access denied: Canonical root resolves to a filesystem root');
    err.status = 403;
    throw err;
  }

  let stat;
  try {
    stat = fs.statSync(realRoot);
  } catch {
    const err = new Error('Access denied: Cannot inspect workspace root directory');
    err.status = 403;
    throw err;
  }

  return verifyCanonicalRoot(realRoot, stat, allowedRoots);
}

async function assertRootPathAllowedAsync(rootPath, allowedRoots) {
  const resolved = validateRootPathSyntax(rootPath, allowedRoots);

  let realRoot;
  try {
    realRoot = await fs.promises.realpath(resolved);
  } catch (fsErr) {
    throw mapRealpathRootError(fsErr);
  }

  if (isFilesystemRoot(realRoot)) {
    const err = new Error('Access denied: Canonical root resolves to a filesystem root');
    err.status = 403;
    throw err;
  }

  let stat;
  try {
    stat = await fs.promises.stat(realRoot);
  } catch {
    const err = new Error('Access denied: Cannot inspect workspace root directory');
    err.status = 403;
    throw err;
  }

  return verifyCanonicalRoot(realRoot, stat, allowedRoots);
}

module.exports = {
  isFilesystemRoot,
  isPathWithinRoot,
  hasWindowsReservedOrAdsSegment,
  parseAllowedRoots,
  assertRootPathAllowed,
  assertRootPathAllowedAsync
};
