/**
 * KS Sentinel 2.0 — Host-Enforced Typed Git Provider
 * Phase 4 / P4-4: Controlled Git Integration
 *
 * Security guarantees:
 * - Executes `git` strictly via child_process.execFile(..., { shell: false })
 * - Scrubs Gateway/Agent secrets from child process environment; disables terminal prompts
 * - Re-enforces ALLOWED_WORKSPACE_ROOTS and verifies canonical git toplevel stays within workspace root
 * - Blocks sensitive files (.env, keys, credentials, .git) via sensitiveFilePolicy
 * - Rejects `-` flag injection, path traversal, symlinks escaping repo, force-push, and arbitrary refspecs
 * - Redacts embedded credentials from remote URLs and bounds diff outputs to 512 KB
 */

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const {
  assertRootPathAllowedAsync,
  isPathWithinRoot,
  hasWindowsReservedOrAdsSegment
} = require('../filesystem/pathPolicy');
const { assertNotSensitivePath } = require('../filesystem/sensitiveFilePolicy');

const MAX_DIFF_BYTES = 512 * 1024;
const DEFAULT_GIT_TIMEOUT_MS = 10000;
const NETWORK_GIT_TIMEOUT_MS = 28000;
const GIT_REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/;
const GIT_REMOTE_RE = /^[A-Za-z0-9._-]{1,64}$/;

const SECRET_ENV_KEYS = [
  'AGENT_SECRET',
  'AGENT_CREDENTIALS',
  'AGENT_MASTER_KEY',
  'AUTH_PASSWORD',
  'AUTH_PASSWORD_HASH',
  'AUTH_USERNAME',
  'AI_API_KEY',
  'RAKSHAK_HMAC_SECRET'
];

function buildSafeGitEnv() {
  const env = { ...process.env };
  for (const key of SECRET_ENV_KEYS) {
    delete env[key];
  }
  env.GIT_TERMINAL_PROMPT = '0';
  env.GCM_INTERACTIVE = 'never';
  env.LC_ALL = 'C';
  return env;
}

function scrubCredentialUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      parsed.username = '***';
      parsed.password = '';
      return parsed.toString();
    }
    return trimmed;
  } catch {
    return trimmed.replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@\s]+)@/g, '$1***@');
  }
}

function toGitSafeDirectoryArg(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') {
    throw new Error('Invalid safe.directory path.');
  }
  const normalized = path.resolve(dirPath).replace(/\\/g, '/');
  if (!normalized || normalized === '*' || normalized.includes('\0')) {
    throw new Error('Unsafe safe.directory value rejected.');
  }
  return normalized;
}

function runGit(args, { cwd, safeDirectory = null, timeoutMs = DEFAULT_GIT_TIMEOUT_MS, maxBuffer = 2 * 1024 * 1024 } = {}) {
  const effectiveArgs = safeDirectory
    ? ['-c', `safe.directory=${toGitSafeDirectoryArg(safeDirectory)}`, ...args]
    : args;

  return new Promise((resolve, reject) => {
    execFile(
      'git',
      effectiveArgs,
      {
        cwd,
        shell: false,
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer,
        encoding: 'utf8',
        env: buildSafeGitEnv()
      },
      (err, stdout = '', stderr = '') => {
        if (!err) {
          return resolve({ stdout, stderr });
        }

        if (err.code === 'ENOENT') {
          const e = new Error('Git CLI is not installed or unavailable on host machine.');
          e.status = 503;
          e.code = 'GIT_UNAVAILABLE';
          return reject(e);
        }

        if (err.killed || err.signal === 'SIGTERM' || err.code === 'ETIMEDOUT') {
          const e = new Error('Git operation timed out.');
          e.status = 504;
          e.code = 'GIT_TIMEOUT';
          return reject(e);
        }

        if (err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
          return resolve({ stdout: String(stdout || ''), stderr: String(stderr || ''), bufferExceeded: true });
        }

        const msg = String(stderr || err.message || 'Git command failed').trim();
        const e = new Error(msg.length > 500 ? `${msg.slice(0, 500)}...` : msg);
        e.status = /not a git repository/i.test(msg) ? 400 : 422;
        e.code = /not a git repository/i.test(msg) ? 'NOT_A_GIT_REPOSITORY' : 'GIT_COMMAND_FAILED';
        e.stderr = msg;
        return reject(e);
      }
    );
  });
}

function runRepoGit(repoRoot, args, options = {}) {
  return runGit(args, {
    ...options,
    cwd: repoRoot,
    safeDirectory: repoRoot
  });
}

async function resolveAuthorizedGitRepo(rootPath, allowedRoots) {
  const realRoot = await assertRootPathAllowedAsync(rootPath, allowedRoots);
  const { stdout } = await runGit(['rev-parse', '--show-toplevel'], {
    cwd: realRoot,
    safeDirectory: realRoot
  });
  const topRaw = stdout.trim();
  if (!topRaw) {
    const err = new Error('Directory is not a valid Git repository.');
    err.status = 400;
    err.code = 'NOT_A_GIT_REPOSITORY';
    throw err;
  }

  let realToplevel;
  try {
    realToplevel = await fs.promises.realpath(path.resolve(topRaw));
  } catch {
    const err = new Error('Cannot resolve canonical Git repository root.');
    err.status = 403;
    throw err;
  }

  if (!isPathWithinRoot(realToplevel, realRoot) || !allowedRoots.some((r) => isPathWithinRoot(realToplevel, r))) {
    const err = new Error('Access denied: Git repository root escapes authorized workspace rootPath.');
    err.status = 403;
    err.code = 'GIT_ROOT_OUTSIDE_WORKSPACE';
    throw err;
  }

  return { realRoot, repoRoot: realToplevel };
}

function validateGitRefName(refName, fieldName = 'branch') {
  if (!refName || typeof refName !== 'string') {
    const err = new Error(`${fieldName} is required.`);
    err.status = 400;
    throw err;
  }
  const trimmed = refName.trim();
  if (
    !GIT_REF_RE.test(trimmed) ||
    trimmed.startsWith('-') ||
    trimmed.includes('..') ||
    trimmed.includes('@{') ||
    trimmed.includes('//') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('/') ||
    trimmed.endsWith('.lock') ||
    trimmed.includes(':')
  ) {
    const err = new Error(`Invalid Git ${fieldName} name.`);
    err.status = 400;
    err.code = 'INVALID_GIT_REF';
    throw err;
  }
  return trimmed;
}

function validateRemoteName(remote = 'origin') {
  const trimmed = String(remote || 'origin').trim();
  if (!GIT_REMOTE_RE.test(trimmed) || trimmed.startsWith('-')) {
    const err = new Error('Invalid Git remote name.');
    err.status = 400;
    err.code = 'INVALID_GIT_REMOTE';
    throw err;
  }
  return trimmed;
}

async function validateRepoRelativeFilePath(rawRel, repoRoot) {
  if (!rawRel || typeof rawRel !== 'string') {
    const err = new Error('Repository file path must be a non-empty string.');
    err.status = 400;
    throw err;
  }
  const trimmed = rawRel.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.startsWith('-') ||
    trimmed.startsWith('\\\\') ||
    trimmed.startsWith('//') ||
    path.isAbsolute(trimmed) ||
    trimmed.includes('..') ||
    /%(2e|2f|5c|25)/i.test(trimmed) ||
    hasWindowsReservedOrAdsSegment(trimmed)
  ) {
    const err = new Error('Access denied: Invalid or unsafe repository file path.');
    err.status = 403;
    err.code = 'INVALID_GIT_FILE_PATH';
    throw err;
  }

  const normalized = trimmed.replace(/\\/g, '/').replace(/^\/+/, '');
  assertNotSensitivePath(normalized);

  const absTarget = path.resolve(repoRoot, normalized);
  if (!isPathWithinRoot(absTarget, repoRoot)) {
    const err = new Error('Access denied: File path escapes repository root.');
    err.status = 403;
    throw err;
  }

  try {
    const realTarget = await fs.promises.realpath(absTarget);
    if (!isPathWithinRoot(realTarget, repoRoot)) {
      const err = new Error('Access denied: Symlink target escapes repository root.');
      err.status = 403;
      err.code = 'SYMLINK_ESCAPE_BLOCKED';
      throw err;
    }
  } catch (fsErr) {
    if (fsErr && fsErr.code && fsErr.code !== 'ENOENT') {
      throw fsErr;
    }
  }

  return normalized;
}

function parsePorcelainStatus(stdout) {
  const lines = String(stdout || '').split(/\r?\n/).filter(Boolean);
  let branch = 'HEAD';
  let upstream = null;
  let ahead = 0;
  let behind = 0;
  const staged = [];
  const unstaged = [];
  const untracked = [];

  for (const line of lines) {
    if (line.startsWith('## ')) {
      const header = line.slice(3);
      const trackMatch = header.match(/^([^\s.]+)(?:\.\.\.([^\s\[]+))?(?:\s+\[(.*)\])?/);
      if (header.startsWith('No commits yet on ')) {
        branch = header.replace('No commits yet on ', '').trim();
      } else if (trackMatch) {
        branch = trackMatch[1];
        upstream = trackMatch[2] || null;
        const bracket = trackMatch[3] || '';
        const aMatch = bracket.match(/ahead (\d+)/);
        const bMatch = bracket.match(/behind (\d+)/);
        if (aMatch) ahead = Number(aMatch[1]);
        if (bMatch) behind = Number(bMatch[1]);
      }
      continue;
    }

    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    const filePath = line.slice(3).trim();

    if (x === '?' && y === '?') {
      untracked.push(filePath);
      continue;
    }
    if (x !== ' ' && x !== '?') {
      staged.push({ path: filePath, status: x });
    }
    if (y !== ' ' && y !== '?') {
      unstaged.push({ path: filePath, status: y });
    }
  }

  return {
    branch,
    upstream,
    ahead,
    behind,
    clean: staged.length === 0 && unstaged.length === 0 && untracked.length === 0,
    staged,
    unstaged,
    untracked
  };
}

async function gitStatus(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const { stdout } = await runRepoGit(repoRoot, ['status', '--porcelain=v1', '-b', '-uall']);
  return {
    repoRoot,
    ...parsePorcelainStatus(stdout)
  };
}

async function gitDiff(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const args = ['diff', '--no-ext-diff'];
  if (params.staged) {
    args.push('--cached');
  }

  let validatedFile = null;
  if (params.file) {
    validatedFile = await validateRepoRelativeFilePath(params.file, repoRoot);
    args.push('--', validatedFile);
  } else {
    args.push('--', '.', ':!.env', ':!.env.*', ':!*.env', ':!*.pem', ':!*.key');
  }

  const { stdout, bufferExceeded } = await runRepoGit(repoRoot, args);
  const rawBuf = Buffer.from(stdout || '', 'utf8');
  const truncated = Boolean(bufferExceeded || rawBuf.length > MAX_DIFF_BYTES);
  const diff = truncated ? rawBuf.subarray(0, MAX_DIFF_BYTES).toString('utf8') : (stdout || '');

  return {
    repoRoot,
    staged: Boolean(params.staged),
    file: validatedFile,
    diff,
    bytes: Buffer.byteLength(diff, 'utf8'),
    truncated
  };
}

async function gitLog(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.limit ?? 20, 10) || 20));
  const offset = Math.max(0, Number.parseInt(params.offset ?? 0, 10) || 0);
  const sep = '\x1f';
  const recSep = '\x1e';
  const format = `%H${sep}%h${sep}%an${sep}%aI${sep}%s${recSep}`;

  let stdout = '';
  try {
    const res = await runRepoGit(
      repoRoot,
      ['log', `--skip=${offset}`, `-n`, String(limit), `--format=${format}`]
    );
    stdout = res.stdout;
  } catch (err) {
    // Handle empty repository with no HEAD commits gracefully
    if (err.stderr && /does not have any commits yet/i.test(err.stderr)) {
      return { repoRoot, commits: [], offset, limit, totalReturned: 0 };
    }
    throw err;
  }

  const commits = stdout
    .split(recSep)
    .map((r) => r.trim())
    .filter(Boolean)
    .map((rec) => {
      const [hash, shortHash, author, date, subject] = rec.split(sep);
      return { hash, shortHash, author, date, subject };
    });

  return {
    repoRoot,
    commits,
    offset,
    limit,
    totalReturned: commits.length
  };
}

async function gitBranches(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const { stdout } = await runRepoGit(
    repoRoot,
    ['branch', '--format=%(HEAD)%09%(refname:short)%09%(objectname:short)']
  );
  const branches = [];
  let current = null;

  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    const [headMark, name, commit] = line.split('\t');
    const isCurrent = headMark.trim() === '*';
    if (isCurrent) current = name;
    branches.push({ name, current: isCurrent, commit });
  }

  return { repoRoot, current, branches };
}

async function gitRemotes(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const { stdout } = await runRepoGit(repoRoot, ['remote', '-v']);
  const map = new Map();

  for (const line of stdout.split(/\r?\n/).filter(Boolean)) {
    const match = line.match(/^([^\s]+)\s+([^\s]+)\s+\((fetch|push)\)$/);
    if (!match) continue;
    const [, name, url, kind] = match;
    if (!map.has(name)) {
      map.set(name, { name, fetchUrl: null, pushUrl: null });
    }
    const entry = map.get(name);
    const safeUrl = scrubCredentialUrl(url);
    if (kind === 'fetch') entry.fetchUrl = safeUrl;
    if (kind === 'push') entry.pushUrl = safeUrl;
  }

  return { repoRoot, remotes: Array.from(map.values()) };
}

async function gitStage(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  if (!Array.isArray(params.files) || params.files.length === 0 || params.files.length > 100) {
    const err = new Error('files must be a non-empty array of up to 100 relative paths.');
    err.status = 400;
    throw err;
  }

  const cleanFiles = [];
  for (const f of params.files) {
    cleanFiles.push(await validateRepoRelativeFilePath(f, repoRoot));
  }

  await runRepoGit(repoRoot, ['add', '--', ...cleanFiles]);
  return { repoRoot, stagedFiles: cleanFiles };
}

async function gitUnstage(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  if (!Array.isArray(params.files) || params.files.length === 0 || params.files.length > 100) {
    const err = new Error('files must be a non-empty array of up to 100 relative paths.');
    err.status = 400;
    throw err;
  }

  const cleanFiles = [];
  for (const f of params.files) {
    cleanFiles.push(await validateRepoRelativeFilePath(f, repoRoot));
  }

  await runRepoGit(repoRoot, ['reset', '-q', 'HEAD', '--', ...cleanFiles]);
  return { repoRoot, unstagedFiles: cleanFiles };
}

async function gitCommit(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const msg = typeof params.message === 'string' ? params.message.trim() : '';
  if (!msg || msg.includes('\0') || msg.length > 2000) {
    const err = new Error('Commit message must be a valid non-empty string up to 2000 characters.');
    err.status = 400;
    throw err;
  }

  const { stdout: cachedFilesOut } = await runRepoGit(repoRoot, ['diff', '--cached', '--name-only']);
  const stagedNames = cachedFilesOut.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (stagedNames.length === 0) {
    const err = new Error('No staged changes available to commit.');
    err.status = 400;
    err.code = 'NO_STAGED_CHANGES';
    throw err;
  }

  for (const name of stagedNames) {
    assertNotSensitivePath(name);
  }

  await runRepoGit(repoRoot, ['commit', '-m', msg]);
  const { stdout: headHash } = await runRepoGit(repoRoot, ['rev-parse', 'HEAD']);
  return {
    repoRoot,
    commit: headHash.trim(),
    message: msg,
    filesCount: stagedNames.length
  };
}

async function gitBranchCreate(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const branch = validateGitRefName(params.branch, 'branch');
  if (params.checkout) {
    await runRepoGit(repoRoot, ['checkout', '-b', branch]);
  } else {
    await runRepoGit(repoRoot, ['branch', branch]);
  }
  return { repoRoot, branch, checkedOut: Boolean(params.checkout) };
}

async function gitCheckout(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const branch = validateGitRefName(params.branch, 'branch');

  try {
    await runRepoGit(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  } catch {
    const err = new Error(`Local branch '${branch}' does not exist.`);
    err.status = 404;
    err.code = 'BRANCH_NOT_FOUND';
    throw err;
  }

  await runRepoGit(repoRoot, ['checkout', branch]);
  return { repoRoot, branch };
}

async function resolveCurrentBranch(repoRoot) {
  const { stdout } = await runRepoGit(repoRoot, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const current = stdout.trim();
  if (!current || current === 'HEAD') {
    const err = new Error('Detached HEAD cannot run remote sync without an explicit local branch.');
    err.status = 400;
    err.code = 'DETACHED_HEAD';
    throw err;
  }
  return validateGitRefName(current, 'branch');
}

async function gitPull(params, options) {
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const remote = validateRemoteName(params.remote);
  const branch = params.branch ? validateGitRefName(params.branch, 'branch') : await resolveCurrentBranch(repoRoot);
  const { stdout } = await runRepoGit(repoRoot, ['pull', '--ff-only', remote, branch], {
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
  return { repoRoot, remote, branch, summary: stdout.trim() };
}

async function gitPush(params, options) {
  if (params.force) {
    const err = new Error('Force push is prohibited by KS Sentinel security policy.');
    err.status = 403;
    err.code = 'FORCE_PUSH_PROHIBITED';
    throw err;
  }
  const { repoRoot } = await resolveAuthorizedGitRepo(params.rootPath, options.allowedRoots);
  const remote = validateRemoteName(params.remote);
  const branch = params.branch ? validateGitRefName(params.branch, 'branch') : await resolveCurrentBranch(repoRoot);
  const { stdout, stderr } = await runRepoGit(repoRoot, ['push', remote, branch], {
    timeoutMs: NETWORK_GIT_TIMEOUT_MS
  });
  return {
    repoRoot,
    remote,
    branch,
    summary: String(stdout || stderr || 'Pushed cleanly').trim()
  };
}

const GIT_HANDLERS = {
  'workspace.git.status': gitStatus,
  'workspace.git.diff': gitDiff,
  'workspace.git.log': gitLog,
  'workspace.git.branches': gitBranches,
  'workspace.git.remotes': gitRemotes,
  'workspace.git.stage': gitStage,
  'workspace.git.unstage': gitUnstage,
  'workspace.git.commit': gitCommit,
  'workspace.git.branch.create': gitBranchCreate,
  'workspace.git.checkout': gitCheckout,
  'workspace.git.pull': gitPull,
  'workspace.git.push': gitPush
};

async function executeGitCapability(capability, params = {}, options = {}) {
  const handler = GIT_HANDLERS[capability];
  if (!handler) {
    const err = new Error(`Unsupported Git capability: ${capability}`);
    err.status = 400;
    err.code = 'UNSUPPORTED_GIT_CAPABILITY';
    throw err;
  }
  return await handler(params || {}, options);
}

module.exports = {
  executeGitCapability,
  scrubCredentialUrl,
  validateGitRefName,
  validateRemoteName,
  MAX_DIFF_BYTES
};
