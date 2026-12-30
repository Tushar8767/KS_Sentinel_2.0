/**
 * KS Sentinel 2.0 — Host-Enforced Project Snapshot & Recovery Provider
 * Module 17: Snapshots / Recovery
 *
 * Security invariants:
 * - Strict canonical containment inside ALLOWED_WORKSPACE_ROOTS
 * - Excludes sensitive files (.env*, private keys, credentials, .git, symlinks)
 * - Bounded capture limits (files, per-file size, total snapshot size, retention)
 * - Isolated host snapshot storage outside the target project working tree
 * - SHA-256 tamper verification on every snapshotted file prior to rollback
 * - Non-read-only mutations (create, keep, delete, rollback) require signed Broker grants
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  assertRootPathAllowedAsync,
  isPathWithinRoot,
  hasWindowsReservedOrAdsSegment,
  parseAllowedRoots
} = require('../filesystem/pathPolicy');
const { isSensitiveRelativePath } = require('../filesystem/sensitiveFilePolicy');
const { executeGitCapability } = require('../git/gitProvider');

const DEFAULT_SNAPSHOT_ROOT = path.resolve(__dirname, '../../data/snapshots');
const SNAPSHOT_ID_RE = /^snap_[A-Za-z0-9_-]{8,64}$/;
const MAX_SNAPSHOT_FILES = 500;
const MAX_SNAPSHOT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SNAPSHOT_TOTAL_BYTES = 25 * 1024 * 1024;
const MAX_SNAPSHOTS_RETAINED = 25;
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next']);

function createSnapshotError(message, status = 400, code = 'SNAPSHOT_ERROR') {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function validateSnapshotId(rawId) {
  if (!rawId || typeof rawId !== 'string' || !SNAPSHOT_ID_RE.test(rawId.trim())) {
    throw createSnapshotError('Invalid snapshotId format.', 400, 'INVALID_SNAPSHOT_ID');
  }
  return rawId.trim();
}

function normalizeRelativeFile(rel) {
  const clean = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('\0') || clean.includes('..') || hasWindowsReservedOrAdsSegment(clean)) {
    throw createSnapshotError(`Unsafe snapshot entry path: ${clean}`, 403, 'UNSAFE_SNAPSHOT_PATH');
  }
  if (isSensitiveRelativePath(clean)) {
    throw createSnapshotError(`Sensitive path blocked from snapshot operations: ${clean}`, 403, 'SENSITIVE_FILE_BLOCKED');
  }
  return clean;
}

async function resolveSnapshotStoreDir(options = {}) {
  const rawDir = options.snapshotRootDir || process.env.AGENT_SNAPSHOT_DIR || DEFAULT_SNAPSHOT_ROOT;
  await fs.promises.mkdir(rawDir, { recursive: true });
  return await fs.promises.realpath(rawDir);
}

async function resolveExistingSnapshotDir(snapshotId, options = {}) {
  const cleanId = validateSnapshotId(snapshotId);
  const storeRoot = await resolveSnapshotStoreDir(options);
  const candidate = path.resolve(storeRoot, cleanId);
  if (!isPathWithinRoot(candidate, storeRoot)) {
    throw createSnapshotError('Access denied: Snapshot directory escapes snapshot store root.', 403, 'SNAPSHOT_PATH_ESCAPE');
  }
  let realSnap;
  try {
    realSnap = await fs.promises.realpath(candidate);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      throw createSnapshotError(`Snapshot not found: ${cleanId}`, 404, 'SNAPSHOT_NOT_FOUND');
    }
    throw createSnapshotError('Cannot access snapshot storage directory.', 403, 'SNAPSHOT_ACCESS_DENIED');
  }
  if (!isPathWithinRoot(realSnap, storeRoot)) {
    throw createSnapshotError('Access denied: Canonical snapshot directory escapes store root.', 403, 'SNAPSHOT_PATH_ESCAPE');
  }
  const manifestPath = path.join(realSnap, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
  } catch {
    throw createSnapshotError(`Snapshot '${cleanId}' is missing or has corrupted manifest metadata.`, 409, 'SNAPSHOT_CORRUPT');
  }
  return { cleanId, storeRoot, snapshotDir: realSnap, manifestPath, manifest };
}

async function readDescriptorCapped(absPath, maxBytes) {
  const handle = await fs.promises.open(absPath, 'r');
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) {
      return { skip: true, reason: 'not-regular-file' };
    }
    if (stat.size > maxBytes) {
      throw createSnapshotError(`File exceeds maximum snapshot file limit (${maxBytes} bytes).`, 413, 'SNAPSHOT_FILE_TOO_LARGE');
    }
    const buf = Buffer.allocUnsafe(stat.size);
    let totalRead = 0;
    while (totalRead < stat.size) {
      const { bytesRead } = await handle.read(buf, totalRead, stat.size - totalRead, totalRead);
      if (bytesRead === 0) break;
      totalRead += bytesRead;
    }
    const content = totalRead === buf.length ? buf : buf.subarray(0, totalRead);
    return { skip: false, buffer: content, size: content.length, sha256: sha256Buffer(content) };
  } finally {
    await handle.close();
  }
}

async function collectProjectFiles(canonicalRoot, storeRoot = null) {
  const collected = [];

  async function walk(currentDir, relPrefix) {
    let entries;
    try {
      entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const name = entry.name;
      if (entry.isSymbolicLink()) continue;
      if (SKIP_DIRS.has(name)) continue;

      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      if (hasWindowsReservedOrAdsSegment(relPath)) continue;
      if (isSensitiveRelativePath(relPath)) continue;

      const absPath = path.resolve(currentDir, name);
      if (!isPathWithinRoot(absPath, canonicalRoot)) continue;

      let realEntry;
      try {
        realEntry = await fs.promises.realpath(absPath);
      } catch {
        continue;
      }
      if (!isPathWithinRoot(realEntry, canonicalRoot)) continue;
      if (storeRoot && isPathWithinRoot(realEntry, storeRoot)) continue;

      if (entry.isDirectory()) {
        await walk(realEntry, relPath);
      } else if (entry.isFile()) {
        collected.push({ relPath, absPath: realEntry });
        if (collected.length > MAX_SNAPSHOT_FILES) {
          throw createSnapshotError(
            `Project exceeds maximum snapshot file cap (${MAX_SNAPSHOT_FILES} files).`,
            413,
            'SNAPSHOT_TOO_MANY_FILES'
          );
        }
      }
    }
  }

  await walk(canonicalRoot, '');
  return collected;
}

async function resolveTargetRoot(rootPath, options = {}) {
  const allowedRoots = parseAllowedRoots(
    options.allowedRoots !== undefined ? options.allowedRoots : process.env.ALLOWED_WORKSPACE_ROOTS
  );
  return await assertRootPathAllowedAsync(rootPath, allowedRoots);
}

async function createSnapshot(params = {}, options = {}) {
  const allowedRoots = parseAllowedRoots(
    options.allowedRoots !== undefined ? options.allowedRoots : process.env.ALLOWED_WORKSPACE_ROOTS
  );
  const canonicalRoot = await assertRootPathAllowedAsync(params.rootPath, allowedRoots);
  const storeRoot = await resolveSnapshotStoreDir(options);

  // Check snapshot retention count
  const existing = await listSnapshots({ rootPath: canonicalRoot }, options);
  if (existing.snapshots.length >= MAX_SNAPSHOTS_RETAINED) {
    throw createSnapshotError(
      `Snapshot retention limit reached (${MAX_SNAPSHOTS_RETAINED}). Delete an older snapshot first.`,
      409,
      'SNAPSHOT_LIMIT_REACHED'
    );
  }

  const label = String(params.label || 'Pre-Action Recovery Snapshot').trim().slice(0, 120) || 'Pre-Action Recovery Snapshot';
  const reason = String(params.reason || '').trim().slice(0, 256) || null;
  const source = String(params.source || 'human');

  const files = await collectProjectFiles(canonicalRoot, storeRoot);
  const snapshotId = `snap_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
  const snapshotDir = path.join(storeRoot, snapshotId);
  const filesBlobDir = path.join(snapshotDir, 'files');

  let gitMeta = null;
  try {
    const gitStatus = await executeGitCapability('workspace.git.status', { rootPath: canonicalRoot }, { allowedRoots });
    gitMeta = {
      branch: gitStatus.branch,
      clean: Boolean(gitStatus.clean),
      ahead: gitStatus.ahead || 0,
      behind: gitStatus.behind || 0
    };
  } catch {
    gitMeta = null;
  }

  await fs.promises.mkdir(filesBlobDir, { recursive: true });
  const manifestFiles = [];
  let totalBytes = 0;

  try {
    for (const f of files) {
      const cleanRel = normalizeRelativeFile(f.relPath);
      const readRes = await readDescriptorCapped(f.absPath, MAX_SNAPSHOT_FILE_BYTES);
      if (readRes.skip) continue;

      totalBytes += readRes.size;
      if (totalBytes > MAX_SNAPSHOT_TOTAL_BYTES) {
        throw createSnapshotError(
          `Snapshot exceeds maximum total size cap (${MAX_SNAPSHOT_TOTAL_BYTES} bytes).`,
          413,
          'SNAPSHOT_SIZE_LIMIT_EXCEEDED'
        );
      }

      const blobTarget = path.resolve(filesBlobDir, cleanRel);
      if (!isPathWithinRoot(blobTarget, filesBlobDir)) {
        throw createSnapshotError(`Unsafe blob target path: ${cleanRel}`, 403, 'UNSAFE_SNAPSHOT_PATH');
      }
      await fs.promises.mkdir(path.dirname(blobTarget), { recursive: true });
      await fs.promises.writeFile(blobTarget, readRes.buffer);

      manifestFiles.push({
        relativePath: cleanRel,
        size: readRes.size,
        sha256: readRes.sha256
      });
    }

    const manifest = {
      snapshotId,
      label,
      reason,
      source,
      rootPath: canonicalRoot,
      status: 'ACTIVE',
      fileCount: manifestFiles.length,
      totalBytes,
      git: gitMeta,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      files: manifestFiles
    };

    await fs.promises.writeFile(path.join(snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

    const { files: _omitFiles, ...summary } = manifest;
    return summary;
  } catch (err) {
    await fs.promises.rm(snapshotDir, { recursive: true, force: true }).catch(() => {});
    throw err;
  }
}

async function listSnapshots(params = {}, options = {}) {
  let canonicalFilterRoot = null;
  if (params.rootPath) {
    canonicalFilterRoot = await resolveTargetRoot(params.rootPath, options);
  }
  const storeRoot = await resolveSnapshotStoreDir(options);
  let entries;
  try {
    entries = await fs.promises.readdir(storeRoot, { withFileTypes: true });
  } catch {
    return { snapshots: [], total: 0 };
  }

  const snapshots = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SNAPSHOT_ID_RE.test(entry.name)) continue;
    const manifestPath = path.join(storeRoot, entry.name, 'manifest.json');
    try {
      const raw = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8'));
      if (canonicalFilterRoot && raw.rootPath !== canonicalFilterRoot) continue;
      const { files: _omitFiles, ...summary } = raw;
      snapshots.push(summary);
    } catch {
      // Skip incomplete or corrupt snapshot entries
    }
  }

  snapshots.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  return {
    snapshots,
    total: snapshots.length,
    rootPath: canonicalFilterRoot
  };
}

async function diffSnapshot(params = {}, options = {}) {
  const canonicalRoot = await resolveTargetRoot(params.rootPath, options);
  const { manifest } = await resolveExistingSnapshotDir(params.snapshotId, options);
  if (manifest.rootPath !== canonicalRoot) {
    throw createSnapshotError('Snapshot belongs to a different project/workspace rootPath.', 403, 'SNAPSHOT_ROOT_MISMATCH');
  }

  const storeRoot = await resolveSnapshotStoreDir(options);
  const liveFiles = await collectProjectFiles(canonicalRoot, storeRoot);
  const liveMap = new Map(liveFiles.map((f) => [f.relPath, f.absPath]));
  const manifestMap = new Map((manifest.files || []).map((f) => [f.relativePath, f]));

  const modified = [];
  const deleted = [];
  const added = [];
  let unchangedCount = 0;

  for (const [relPath, entry] of manifestMap.entries()) {
    const absLive = liveMap.get(relPath);
    if (!absLive) {
      deleted.push(relPath);
      continue;
    }
    try {
      const readRes = await readDescriptorCapped(absLive, MAX_SNAPSHOT_FILE_BYTES);
      if (readRes.skip || readRes.sha256 !== entry.sha256) {
        modified.push(relPath);
      } else {
        unchangedCount += 1;
      }
    } catch {
      modified.push(relPath);
    }
  }

  for (const relPath of liveMap.keys()) {
    if (!manifestMap.has(relPath)) {
      added.push(relPath);
    }
  }

  return {
    snapshotId: manifest.snapshotId,
    label: manifest.label,
    status: manifest.status,
    rootPath: canonicalRoot,
    modified,
    deleted,
    added,
    unchangedCount,
    totalChanges: modified.length + deleted.length + added.length,
    checkedAt: new Date().toISOString()
  };
}

async function keepSnapshot(params = {}, options = {}) {
  const canonicalRoot = await resolveTargetRoot(params.rootPath, options);
  const { manifestPath, manifest } = await resolveExistingSnapshotDir(params.snapshotId, options);
  if (manifest.rootPath !== canonicalRoot) {
    throw createSnapshotError('Snapshot belongs to a different project/workspace rootPath.', 403, 'SNAPSHOT_ROOT_MISMATCH');
  }

  manifest.status = 'KEPT';
  manifest.keptAt = new Date().toISOString();
  manifest.updatedAt = manifest.keptAt;
  await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  const { files: _omitFiles, ...summary } = manifest;
  return summary;
}

async function rollbackSnapshot(params = {}, options = {}) {
  const canonicalRoot = await resolveTargetRoot(params.rootPath, options);
  const { snapshotDir, manifestPath, manifest } = await resolveExistingSnapshotDir(params.snapshotId, options);
  if (manifest.rootPath !== canonicalRoot) {
    throw createSnapshotError('Snapshot belongs to a different project/workspace rootPath.', 403, 'SNAPSHOT_ROOT_MISMATCH');
  }

  const filesBlobDir = path.join(snapshotDir, 'files');
  const verifiedBlobs = [];

  // Phase 1: Verify SHA-256 integrity of EVERY snapshot blob before writing anything to target root
  for (const entry of (manifest.files || [])) {
    const cleanRel = normalizeRelativeFile(entry.relativePath);
    const blobPath = path.resolve(filesBlobDir, cleanRel);
    if (!isPathWithinRoot(blobPath, filesBlobDir)) {
      throw createSnapshotError(`Unsafe snapshot blob reference: ${cleanRel}`, 403, 'UNSAFE_SNAPSHOT_PATH');
    }
    let buf;
    try {
      buf = await fs.promises.readFile(blobPath);
    } catch {
      throw createSnapshotError(`Snapshot integrity error: missing blob for '${cleanRel}'.`, 409, 'SNAPSHOT_INTEGRITY_ERROR');
    }
    if (sha256Buffer(buf) !== entry.sha256) {
      throw createSnapshotError(`Snapshot integrity check failed for '${cleanRel}' (SHA-256 mismatch).`, 409, 'SNAPSHOT_INTEGRITY_ERROR');
    }

    const targetPath = path.resolve(canonicalRoot, cleanRel);
    if (!isPathWithinRoot(targetPath, canonicalRoot)) {
      throw createSnapshotError(`Target restore path escapes workspace root: ${cleanRel}`, 403, 'SNAPSHOT_PATH_ESCAPE');
    }
    verifiedBlobs.push({ cleanRel, targetPath, buffer: buf });
  }

  // Phase 2: Restore verified blobs inside canonicalRoot (verify no symlink along target path)
  let restoredCount = 0;
  for (const item of verifiedBlobs) {
    const parentDir = path.dirname(item.targetPath);
    await fs.promises.mkdir(parentDir, { recursive: true });
    const realParent = await fs.promises.realpath(parentDir);
    if (!isPathWithinRoot(realParent, canonicalRoot)) {
      throw createSnapshotError(`Target parent directory resolves outside workspace root: ${item.cleanRel}`, 403, 'SNAPSHOT_PATH_ESCAPE');
    }
    try {
      const lstat = await fs.promises.lstat(item.targetPath);
      if (lstat.isSymbolicLink()) {
        throw createSnapshotError(`Refusing to overwrite symbolic link during rollback: ${item.cleanRel}`, 403, 'SYMLINK_BLOCKED');
      }
    } catch (err) {
      if (err && err.code !== 'ENOENT') throw err;
    }

    await fs.promises.writeFile(item.targetPath, item.buffer);
    restoredCount += 1;
  }

  // Phase 3: Optional removal of newly added non-sensitive files since snapshot capture
  let removedAddedCount = 0;
  if (params.removeAdded === true) {
    const storeRoot = await resolveSnapshotStoreDir(options);
    const liveFiles = await collectProjectFiles(canonicalRoot, storeRoot);
    const trackedSet = new Set(verifiedBlobs.map((b) => b.cleanRel));
    for (const f of liveFiles) {
      if (!trackedSet.has(f.relPath) && !isSensitiveRelativePath(f.relPath)) {
        await fs.promises.unlink(f.absPath).catch(() => {});
        removedAddedCount += 1;
      }
    }
  }

  manifest.status = 'ROLLED_BACK';
  manifest.rolledBackAt = new Date().toISOString();
  manifest.updatedAt = manifest.rolledBackAt;
  await fs.promises.writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8');

  return {
    snapshotId: manifest.snapshotId,
    status: manifest.status,
    rootPath: canonicalRoot,
    restoredCount,
    removedAddedCount,
    rolledBackAt: manifest.rolledBackAt
  };
}

async function deleteSnapshot(params = {}, options = {}) {
  const canonicalRoot = await resolveTargetRoot(params.rootPath, options);
  const { cleanId, snapshotDir, manifest } = await resolveExistingSnapshotDir(params.snapshotId, options);
  if (manifest.rootPath !== canonicalRoot) {
    throw createSnapshotError('Snapshot belongs to a different project/workspace rootPath.', 403, 'SNAPSHOT_ROOT_MISMATCH');
  }
  await fs.promises.rm(snapshotDir, { recursive: true, force: false });
  return { deleted: true, snapshotId: cleanId };
}

const SNAPSHOT_HANDLERS = {
  'workspace.snapshot.list': listSnapshots,
  'workspace.snapshot.diff': diffSnapshot,
  'workspace.snapshot.create': createSnapshot,
  'workspace.snapshot.keep': keepSnapshot,
  'workspace.snapshot.rollback': rollbackSnapshot,
  'workspace.snapshot.delete': deleteSnapshot
};

async function executeSnapshotCapability(capability, params = {}, options = {}) {
  const handler = SNAPSHOT_HANDLERS[capability];
  if (!handler) {
    throw createSnapshotError(`Unsupported snapshot capability: ${capability}`, 400, 'UNSUPPORTED_SNAPSHOT_CAPABILITY');
  }
  return await handler(params || {}, options);
}

module.exports = {
  executeSnapshotCapability,
  createSnapshot,
  listSnapshots,
  diffSnapshot,
  keepSnapshot,
  rollbackSnapshot,
  deleteSnapshot,
  MAX_SNAPSHOT_FILES,
  MAX_SNAPSHOT_FILE_BYTES,
  MAX_SNAPSHOT_TOTAL_BYTES,
  MAX_SNAPSHOTS_RETAINED
};
