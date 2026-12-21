/**
 * KS Sentinel 2.0 — Local Sentinel Agent Filesystem Provider
 * Module 7A: Read-Only Sandboxed File Manager
 * Phase 0 / SEC-PATH-01, SEC-PATH-02, SEC-FILE-01
 * Phase 2 / P2-1: Non-Blocking Async I/O, Bounded Directory Pagination & Descriptor Reads
 *
 * Implements safe, read-only filesystem capabilities strictly bounded
 * to host-enforced ALLOWED_WORKSPACE_ROOTS and the authorized Workspace/Project rootPath.
 */

const fs = require('fs');
const path = require('path');
const {
  parseAllowedRoots,
  assertRootPathAllowed,
  assertRootPathAllowedAsync,
  isPathWithinRoot,
  hasWindowsReservedOrAdsSegment
} = require('./pathPolicy');
const {
  isSensitiveRelativePath,
  assertNotSensitivePath
} = require('./sensitiveFilePolicy');

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024; // 2 MB
const DEFAULT_DIR_LIMIT = 100;
const MAX_DIR_LIMIT = 1000;
const DIR_INSPECT_BATCH_SIZE = 32;

// Common text/code extensions explicitly allowed for preview (excludes .env/key extensions)
const TEXT_EXTENSIONS = new Set([
  '.txt', '.md', '.markdown', '.json', '.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs',
  '.html', '.htm', '.css', '.scss', '.sass', '.less', '.xml', '.svg', '.yaml', '.yml',
  '.toml', '.ini', '.cfg', '.conf', '.gitignore', '.gitattributes', '.editorconfig',
  '.sh', '.bash', '.bat', '.cmd', '.ps1', '.py', '.rb', '.php', '.java', '.c', '.cpp',
  '.h', '.hpp', '.cs', '.rs', '.go', '.sql', '.log', '.csv', '.tsv', '.dockerfile',
  '.lock', '.properties', '.example', '.sample', '.template'
]);

const SAFE_DOTFILES = new Set([
  '.gitignore', '.gitattributes', '.editorconfig', '.dockerignore',
  '.prettierrc', '.eslintrc', '.browserslistrc', '.nvmrc', '.npmrc.example'
]);

function getEffectiveAllowedRoots(options = {}) {
  if (options && options.allowedRoots !== undefined) {
    return parseAllowedRoots(options.allowedRoots);
  }
  return parseAllowedRoots(process.env.ALLOWED_WORKSPACE_ROOTS);
}

/**
 * Checks if a string contains URL-encoded or hex traversal sequences.
 */
function containsEncodedTraversal(raw) {
  if (typeof raw !== 'string') return false;
  const pattern = /%(2e|2f|5c|25)/i;
  return pattern.test(raw);
}

/**
 * Validates and normalizes directory pagination parameters (`offset >= 0`, `1 <= limit <= 1000`).
 */
function normalizePaginationOptions(options = {}) {
  let offset = 0;
  if (options.offset !== undefined && options.offset !== null && options.offset !== '') {
    const parsed = Number(options.offset);
    if (!Number.isInteger(parsed) || parsed < 0) {
      const err = new Error('Invalid pagination offset: must be a non-negative integer');
      err.status = 400;
      err.code = 'INVALID_PAGINATION';
      throw err;
    }
    offset = parsed;
  }

  let limit = DEFAULT_DIR_LIMIT;
  if (options.limit !== undefined && options.limit !== null && options.limit !== '') {
    const parsed = Number(options.limit);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_DIR_LIMIT) {
      const err = new Error(`Invalid pagination limit: must be an integer between 1 and ${MAX_DIR_LIMIT}`);
      err.status = 400;
      err.code = 'INVALID_PAGINATION';
      throw err;
    }
    limit = parsed;
  }

  return { offset, limit };
}

/**
 * Validates requested path syntax and containment purely before hitting the filesystem.
 */
function prepareTargetPath(requestedPath, canonicalRoot) {
  if (requestedPath && typeof requestedPath === 'string' && requestedPath.includes('\0')) {
    const err = new Error('Invalid path: null byte detected');
    err.status = 400;
    throw err;
  }

  if (typeof requestedPath === 'string' && (requestedPath.startsWith('\\\\') || requestedPath.startsWith('//'))) {
    const err = new Error('Access denied: UNC paths are prohibited');
    err.status = 400;
    throw err;
  }

  if (typeof requestedPath === 'string' && containsEncodedTraversal(requestedPath)) {
    const err = new Error('Access denied: Encoded traversal sequence detected');
    err.status = 403;
    throw err;
  }

  let decodedSub = requestedPath || '';
  if (typeof decodedSub === 'string' && decodedSub.includes('%')) {
    try {
      decodedSub = decodeURIComponent(decodedSub);
      if (decodedSub.includes('\0')) {
        const err = new Error('Invalid path: null byte detected after decode');
        err.status = 400;
        throw err;
      }
    } catch {
      const err = new Error('Access denied: Malformed URI encoding in path');
      err.status = 400;
      throw err;
    }
  }

  const normalizedRoot = path.resolve(canonicalRoot);
  const rootDrive = path.parse(normalizedRoot).root.toLowerCase();

  let targetPath;
  if (!decodedSub || decodedSub.trim() === '' || decodedSub === '.' || decodedSub === '/' || decodedSub === '\\') {
    targetPath = normalizedRoot;
  } else if (path.isAbsolute(decodedSub)) {
    targetPath = path.resolve(decodedSub);
  } else {
    const sanitizedRel = decodedSub.replace(/^[/\\]+/, '');
    targetPath = path.resolve(normalizedRoot, sanitizedRel);
  }

  targetPath = path.normalize(targetPath);

  const targetDrive = path.parse(targetPath).root.toLowerCase();
  if (rootDrive && targetDrive && rootDrive !== targetDrive) {
    const err = new Error('Access denied: Drive boundary crossing is prohibited');
    err.status = 403;
    throw err;
  }

  const relative = path.relative(normalizedRoot, targetPath);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    const err = new Error('Access denied: Target path escapes authorized root sandbox');
    err.status = 403;
    throw err;
  }

  if (hasWindowsReservedOrAdsSegment(relative)) {
    const err = new Error('Access denied: Invalid or reserved path segment');
    err.status = 403;
    throw err;
  }

  if (!isPathWithinRoot(targetPath, normalizedRoot)) {
    const err = new Error('Access denied: Path is outside authorized workspace root');
    err.status = 403;
    throw err;
  }

  return { normalizedRoot, targetPath };
}

/**
 * Synchronous path resolver preserved for direct policy helper validation.
 */
function resolveSafePath(requestedPath, rootPath, options = {}) {
  const allowedRoots = getEffectiveAllowedRoots(options);
  const canonicalRoot = options.skipAllowlistCheck
    ? path.resolve(rootPath)
    : assertRootPathAllowed(rootPath, allowedRoots);

  const { normalizedRoot, targetPath } = prepareTargetPath(requestedPath, canonicalRoot);

  let realRoot;
  try {
    realRoot = fs.realpathSync(normalizedRoot);
  } catch {
    const err = new Error('Access denied: Workspace root cannot be canonicalized');
    err.status = 403;
    throw err;
  }

  let probe = targetPath;
  while (true) {
    let lstat = null;
    try {
      lstat = fs.lstatSync(probe);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      const deny = new Error('Access denied: Target path cannot be verified safely');
      deny.status = 403;
      throw deny;
    }

    if (lstat) {
      let realProbe;
      try {
        realProbe = fs.realpathSync(probe);
      } catch {
        const deny = new Error('Access denied: Unresolvable or broken symlink detected');
        deny.status = 403;
        throw deny;
      }
      if (!isPathWithinRoot(realProbe, realRoot)) {
        const deny = new Error('Access denied: Symlink or junction escape detected outside authorized root');
        deny.status = 403;
        throw deny;
      }
      break;
    }
  }

  return targetPath;
}

/**
 * Non-blocking asynchronous path resolver validating canonical realpaths and ancestors.
 */
async function resolveSafePathAsync(requestedPath, rootPath, options = {}) {
  const allowedRoots = getEffectiveAllowedRoots(options);
  const canonicalRoot = options.skipAllowlistCheck
    ? path.resolve(rootPath)
    : await assertRootPathAllowedAsync(rootPath, allowedRoots);

  const { normalizedRoot, targetPath } = prepareTargetPath(requestedPath, canonicalRoot);

  let realRoot;
  try {
    realRoot = await fs.promises.realpath(normalizedRoot);
  } catch {
    const err = new Error('Access denied: Workspace root cannot be canonicalized');
    err.status = 403;
    throw err;
  }

  let probe = targetPath;
  while (true) {
    let lstat = null;
    try {
      lstat = await fs.promises.lstat(probe);
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        const parent = path.dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      const deny = new Error('Access denied: Target path cannot be verified safely');
      deny.status = 403;
      throw deny;
    }

    if (lstat) {
      let realProbe;
      try {
        realProbe = await fs.promises.realpath(probe);
      } catch {
        const deny = new Error('Access denied: Unresolvable or broken symlink detected');
        deny.status = 403;
        throw deny;
      }
      if (!isPathWithinRoot(realProbe, realRoot)) {
        const deny = new Error('Access denied: Symlink or junction escape detected outside authorized root');
        deny.status = 403;
        throw deny;
      }
      break;
    }
  }

  return targetPath;
}

/**
 * Deterministic entry comparator: directories first, case-insensitive name, codepoint tiebreaker.
 */
function compareDirItems(a, b) {
  if (a.type !== b.type) {
    return a.type === 'directory' ? -1 : 1;
  }
  const cmp = a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
  if (cmp !== 0) return cmp;
  return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
}

/**
 * Inspects a single directory entry asynchronously, excluding sensitive or escaping entries.
 */
async function inspectDirEntry(entry, targetPath, normalizedRoot, realRoot) {
  const entryFullPath = path.join(targetPath, entry.name);
  const entryRel = path.relative(normalizedRoot, entryFullPath).replace(/\\/g, '/');
  if (isSensitiveRelativePath(entryRel)) {
    return null;
  }

  let entryStat;
  try {
    const lstat = await fs.promises.lstat(entryFullPath);
    if (lstat.isSymbolicLink()) {
      const realEntry = await fs.promises.realpath(entryFullPath);
      if (!isPathWithinRoot(realEntry, realRoot)) {
        return null;
      }
      const realEntryRel = path.relative(realRoot, realEntry).replace(/\\/g, '/');
      if (isSensitiveRelativePath(realEntryRel)) {
        return null;
      }
      entryStat = await fs.promises.stat(realEntry);
    } else {
      entryStat = lstat;
    }
  } catch {
    // Skip inaccessible or broken symlink items
    return null;
  }

  const isDir = entryStat.isDirectory();
  return {
    name: entry.name,
    type: isDir ? 'directory' : 'file',
    size: isDir ? null : entryStat.size,
    extension: isDir ? null : path.extname(entry.name).toLowerCase(),
    modifiedAt: entryStat.mtime.toISOString()
  };
}

/**
 * Lists directory contents asynchronously with bounded pagination and sensitive-entry exclusion.
 * `total` is the count of accessible, non-sensitive, non-escaping entries.
 * `truncated` is true whenever `offset + items.length < total`.
 */
async function listDirectory(subPath, rootPath, options = {}) {
  const { offset, limit } = normalizePaginationOptions(options);
  const allowedRoots = getEffectiveAllowedRoots(options);
  const canonicalRoot = await assertRootPathAllowedAsync(rootPath, allowedRoots);
  const targetPath = await resolveSafePathAsync(subPath, canonicalRoot, { allowedRoots, skipAllowlistCheck: true });

  const normalizedRoot = path.resolve(canonicalRoot);
  const earlyRel = path.relative(normalizedRoot, targetPath).replace(/\\/g, '/');
  assertNotSensitivePath(earlyRel);

  let stat;
  try {
    stat = await fs.promises.stat(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const notFound = new Error(`Directory not found: ${path.basename(targetPath)}`);
      notFound.status = 404;
      throw notFound;
    }
    const deny = new Error(`Cannot access directory: ${path.basename(targetPath)}`);
    deny.status = 403;
    throw deny;
  }

  if (!stat.isDirectory()) {
    const err = new Error(`Path is not a directory: ${path.basename(targetPath)}`);
    err.status = 400;
    throw err;
  }

  const realRoot = await fs.promises.realpath(normalizedRoot);
  const relativeFromRoot = path.relative(normalizedRoot, targetPath).replace(/\\/g, '/');
  const currentPath = relativeFromRoot ? (relativeFromRoot.startsWith('/') ? relativeFromRoot : '/' + relativeFromRoot) : '/';

  const dirEntries = await fs.promises.readdir(targetPath, { withFileTypes: true });

  const items = [];
  for (let i = 0; i < dirEntries.length; i += DIR_INSPECT_BATCH_SIZE) {
    const batch = dirEntries.slice(i, i + DIR_INSPECT_BATCH_SIZE);
    const inspected = await Promise.all(
      batch.map((entry) => inspectDirEntry(entry, targetPath, normalizedRoot, realRoot))
    );
    for (const item of inspected) {
      if (item) {
        items.push(item);
      }
    }
  }

  items.sort(compareDirItems);

  const total = items.length;
  const pagedItems = items.slice(offset, offset + limit);

  return {
    root: path.basename(normalizedRoot),
    currentPath,
    items: pagedItems,
    total,
    truncated: offset + pagedItems.length < total,
    offset,
    limit
  };
}

/**
 * Returns sanitized metadata for a file or directory asynchronously.
 */
async function statPath(filePath, rootPath, options = {}) {
  const allowedRoots = getEffectiveAllowedRoots(options);
  const canonicalRoot = await assertRootPathAllowedAsync(rootPath, allowedRoots);
  const targetPath = await resolveSafePathAsync(filePath, canonicalRoot, { allowedRoots, skipAllowlistCheck: true });
  const normalizedRoot = path.resolve(canonicalRoot);
  assertNotSensitivePath(path.relative(normalizedRoot, targetPath).replace(/\\/g, '/'));

  let realTarget;
  try {
    realTarget = await fs.promises.realpath(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const notFound = new Error(`File or path not found: ${path.basename(targetPath)}`);
      notFound.status = 404;
      throw notFound;
    }
    const deny = new Error(`Access denied: Cannot resolve ${path.basename(targetPath)}`);
    deny.status = 403;
    throw deny;
  }

  const realRoot = await fs.promises.realpath(canonicalRoot);
  if (!isPathWithinRoot(realTarget, realRoot)) {
    const err = new Error('Access denied: Symlink escape detected outside authorized root');
    err.status = 403;
    throw err;
  }
  assertNotSensitivePath(path.relative(realRoot, realTarget).replace(/\\/g, '/'));

  const stat = await fs.promises.stat(realTarget);
  const relativeFromRoot = path.relative(normalizedRoot, targetPath).replace(/\\/g, '/');
  const relativePath = relativeFromRoot ? (relativeFromRoot.startsWith('/') ? relativeFromRoot : '/' + relativeFromRoot) : '/';

  return {
    name: path.basename(targetPath),
    type: stat.isDirectory() ? 'directory' : 'file',
    size: stat.size,
    extension: stat.isFile() ? path.extname(targetPath).toLowerCase() : null,
    createdAt: stat.birthtime.toISOString(),
    modifiedAt: stat.mtime.toISOString(),
    relativePath
  };
}

/**
 * Reads bounded text/code content through an opened file descriptor (`O_NOFOLLOW` where OS supports it)
 * so fstat type/size checks and bounded reads operate on the same open file handle.
 */
async function readFileContent(filePath, rootPath, maxBytes = MAX_PREVIEW_BYTES, options = {}) {
  const allowedRoots = getEffectiveAllowedRoots(options);
  const canonicalRoot = await assertRootPathAllowedAsync(rootPath, allowedRoots);
  const targetPath = await resolveSafePathAsync(filePath, canonicalRoot, { allowedRoots, skipAllowlistCheck: true });
  const normalizedRoot = path.resolve(canonicalRoot);
  assertNotSensitivePath(path.relative(normalizedRoot, targetPath).replace(/\\/g, '/'));

  let effectiveLimit = MAX_PREVIEW_BYTES;
  if (maxBytes !== undefined && maxBytes !== null) {
    const parsedMax = Number(maxBytes);
    if (!Number.isInteger(parsedMax) || parsedMax < 1) {
      const err = new Error('maxBytes must be a positive integer');
      err.status = 400;
      throw err;
    }
    effectiveLimit = Math.min(parsedMax, MAX_PREVIEW_BYTES);
  }

  let realTarget;
  try {
    realTarget = await fs.promises.realpath(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const notFound = new Error(`File not found: ${path.basename(targetPath)}`);
      notFound.status = 404;
      throw notFound;
    }
    const deny = new Error(`Access denied: Cannot resolve ${path.basename(targetPath)}`);
    deny.status = 403;
    throw deny;
  }

  const realRoot = await fs.promises.realpath(canonicalRoot);
  if (!isPathWithinRoot(realTarget, realRoot)) {
    const err = new Error('Access denied: Symlink escape detected outside authorized root');
    err.status = 403;
    throw err;
  }
  assertNotSensitivePath(path.relative(realRoot, realTarget).replace(/\\/g, '/'));

  if (typeof options._beforeOpenHook === 'function') {
    await options._beforeOpenHook(realTarget, targetPath);
  }

  // O_NOFOLLOW is enforced natively on POSIX; on Windows CRT it is undefined and ignored by the OS
  const openFlags = fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0);
  let handle;
  try {
    handle = await fs.promises.open(realTarget, openFlags);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const notFound = new Error(`File not found: ${path.basename(targetPath)}`);
      notFound.status = 404;
      throw notFound;
    }
    if (err && err.code === 'ELOOP') {
      const deny = new Error('Access denied: Symlink replacement blocked during descriptor open');
      deny.status = 403;
      throw deny;
    }
    if (err && err.code === 'EISDIR') {
      const dirErr = new Error(`Cannot read content of directory: ${path.basename(targetPath)}`);
      dirErr.status = 400;
      throw dirErr;
    }
    const deny = new Error(`Access denied: Cannot open ${path.basename(targetPath)}`);
    deny.status = 403;
    throw deny;
  }

  let stat;
  let buffer;
  try {
    stat = await handle.stat();
    if (stat.isDirectory() || !stat.isFile()) {
      const err = new Error(`Cannot read content of directory: ${path.basename(targetPath)}`);
      err.status = 400;
      throw err;
    }

    if (stat.size > effectiveLimit) {
      const err = new Error(`File too large for preview (${(stat.size / 1024 / 1024).toFixed(2)} MB). Maximum allowed size is ${(effectiveLimit / 1024 / 1024).toFixed(0)} MB.`);
      err.status = 413;
      throw err;
    }

    const maxReadBytes = effectiveLimit + 1;
    const chunks = [];
    let totalRead = 0;
    let position = 0;
    const chunkSize = Math.min(64 * 1024, maxReadBytes);

    while (totalRead < maxReadBytes) {
      const toRead = Math.min(chunkSize, maxReadBytes - totalRead);
      const buf = Buffer.allocUnsafe(toRead);
      const { bytesRead } = await handle.read(buf, 0, toRead, position);
      if (bytesRead === 0) break;
      chunks.push(bytesRead === toRead ? buf : buf.subarray(0, bytesRead));
      totalRead += bytesRead;
      position += bytesRead;

      if (totalRead > effectiveLimit) {
        const err = new Error(`File too large for preview (> ${effectiveLimit} bytes)`);
        err.status = 413;
        throw err;
      }
    }

    buffer = Buffer.concat(chunks, totalRead);
  } finally {
    await handle.close();
  }

  const ext = path.extname(targetPath).toLowerCase();
  const baseName = path.basename(targetPath).toLowerCase();
  const isRecognizedText = TEXT_EXTENSIONS.has(ext) || SAFE_DOTFILES.has(baseName);

  const sampleLimit = Math.min(buffer.length, 8000);
  let isBinary = false;
  for (let i = 0; i < sampleLimit; i++) {
    if (buffer[i] === 0) {
      isBinary = true;
      break;
    }
  }

  if (isBinary && !isRecognizedText) {
    const err = new Error(`Binary file preview is not supported for ${path.basename(targetPath)}`);
    err.status = 400;
    throw err;
  }

  const relativeFromRoot = path.relative(normalizedRoot, targetPath).replace(/\\/g, '/');
  const relativePath = relativeFromRoot ? (relativeFromRoot.startsWith('/') ? relativeFromRoot : '/' + relativeFromRoot) : '/' + path.basename(targetPath);

  return {
    name: path.basename(targetPath),
    relativePath,
    extension: ext,
    size: buffer.length,
    modifiedAt: stat.mtime.toISOString(),
    content: buffer.toString('utf8')
  };
}

/**
 * Capability dispatcher for filesystem operations.
 */
async function executeFileCapability(capability, params = {}, options = {}) {
  const { rootPath, subPath, filePath, maxBytes, offset, limit } = params;

  if (!rootPath) {
    const err = new Error('rootPath is required for filesystem capability execution');
    err.status = 400;
    throw err;
  }

  switch (capability) {
    case 'workspace.file.list':
      return await listDirectory(subPath, rootPath, { ...options, offset, limit });

    case 'workspace.file.stat':
      return await statPath(filePath || subPath, rootPath, options);

    case 'workspace.file.read':
      return await readFileContent(filePath, rootPath, maxBytes, options);

    default: {
      const err = new Error(`Unsupported filesystem capability: ${capability}`);
      err.status = 400;
      throw err;
    }
  }
}

module.exports = {
  MAX_PREVIEW_BYTES,
  DEFAULT_DIR_LIMIT,
  MAX_DIR_LIMIT,
  normalizePaginationOptions,
  resolveSafePath,
  resolveSafePathAsync,
  listDirectory,
  statPath,
  readFileContent,
  executeFileCapability
};
