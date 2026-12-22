/**
 * KS Sentinel 2.0 — Read-Only Host Project Health Inspector
 * Module 16: Project Health
 *
 * Inspects authorized project directories strictly within ALLOWED_WORKSPACE_ROOTS:
 * - Git status/branch cleanliness via typed GitProvider
 * - Dependencies (manifest, lockfile, node_modules existence; zero script execution)
 * - Build configuration & artifact existence
 * - Test script presence & bounded test file discovery
 * - Environment hygiene (.gitignore .env coverage, .env.example, Node version; zero .env reads)
 * - Static security hygiene (non-secret checks combined with Gateway security telemetry)
 */

const fs = require('fs');
const path = require('path');
const {
  assertRootPathAllowedAsync,
  isPathWithinRoot,
  parseAllowedRoots
} = require('../filesystem/pathPolicy');
const { isSensitiveRelativePath } = require('../filesystem/sensitiveFilePolicy');
const { executeFileCapability } = require('../filesystem/fileProvider');
const { executeGitCapability } = require('../git/gitProvider');

const MAX_MANIFEST_BYTES = 128 * 1024;
const MAX_SCAN_DEPTH = 4;
const MAX_SCAN_ENTRIES = 400;

function extractNodeMajor(versionStr) {
  const match = String(versionStr || '').match(/(\d+)/);
  return match ? Number.parseInt(match[1], 10) : null;
}

function satisfiesSimpleNodeEngine(engineSpec, currentVersion = process.version) {
  if (!engineSpec || typeof engineSpec !== 'string') return true;
  const curMajor = extractNodeMajor(currentVersion);
  const reqMajor = extractNodeMajor(engineSpec);
  if (!curMajor || !reqMajor) return true;
  if (engineSpec.includes('>=')) return curMajor >= reqMajor;
  return curMajor >= reqMajor;
}

function isTestFileName(relPath) {
  const norm = relPath.replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)(tests?|__tests__)\//.test(norm) ||
    /\.(test|spec)\.[a-z0-9]+$/i.test(norm)
  );
}

async function countTestFilesBounded(canonicalRoot) {
  let visited = 0;
  let testFiles = 0;

  async function walk(dirPath, relPrefix, depth) {
    if (depth > MAX_SCAN_DEPTH || visited >= MAX_SCAN_ENTRIES) return;
    let entries;
    try {
      entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      if (visited >= MAX_SCAN_ENTRIES) break;
      const name = entry.name;
      if (name === 'node_modules' || name === '.git' || name === 'dist' || name === 'build') {
        continue;
      }
      if (entry.isSymbolicLink()) continue;

      const relPath = relPrefix ? `${relPrefix}/${name}` : name;
      if (isSensitiveRelativePath(relPath)) continue;

      const absPath = path.resolve(dirPath, name);
      if (!isPathWithinRoot(absPath, canonicalRoot)) continue;

      visited += 1;
      if (entry.isDirectory()) {
        await walk(absPath, relPath, depth + 1);
      } else if (entry.isFile() && isTestFileName(relPath)) {
        testFiles += 1;
      }
    }
  }

  await walk(canonicalRoot, '', 0);
  return { testFiles, scannedEntries: visited };
}

async function safeReadFile(fileExecutor, rootPath, filePath, allowedRoots) {
  try {
    return await fileExecutor('workspace.file.read', {
      rootPath,
      filePath,
      maxBytes: MAX_MANIFEST_BYTES
    }, { allowedRoots });
  } catch {
    return null;
  }
}

async function safeStatPath(fileExecutor, rootPath, filePath, allowedRoots) {
  try {
    return await fileExecutor('workspace.file.stat', {
      rootPath,
      filePath
    }, { allowedRoots });
  } catch {
    return null;
  }
}

async function inspectProjectHealth(params = {}, options = {}) {
  const allowedRoots = parseAllowedRoots(
    options.allowedRoots !== undefined ? options.allowedRoots : process.env.ALLOWED_WORKSPACE_ROOTS
  );
  const canonicalRoot = await assertRootPathAllowedAsync(params.rootPath, allowedRoots);
  const fileExecutor = options.fileExecutor || executeFileCapability;
  const gitExecutor = options.gitExecutor || executeGitCapability;

  // 1. Inspect core non-sensitive manifests & config files
  const [
    pkgRead,
    gitignoreRead,
    lockNpm,
    lockYarn,
    lockPnpm,
    nodeModulesStat,
    requirementsStat,
    pyprojectStat,
    envExampleStat,
    distStat,
    clientDistStat,
    buildStat,
    tsConfigStat,
    viteConfigStat,
    clientViteStat
  ] = await Promise.all([
    safeReadFile(fileExecutor, canonicalRoot, 'package.json', allowedRoots),
    safeReadFile(fileExecutor, canonicalRoot, '.gitignore', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'package-lock.json', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'yarn.lock', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'pnpm-lock.yaml', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'node_modules', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'requirements.txt', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'pyproject.toml', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, '.env.example', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'dist', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'client/dist', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'build', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'tsconfig.json', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'vite.config.js', allowedRoots),
    safeStatPath(fileExecutor, canonicalRoot, 'client/vite.config.js', allowedRoots)
  ]);

  let pkgJson = null;
  let pkgParseError = false;
  if (pkgRead && typeof pkgRead.content === 'string') {
    try {
      pkgJson = JSON.parse(pkgRead.content);
    } catch {
      pkgParseError = true;
    }
  }

  // 2. Git Health
  let gitCheck;
  try {
    const status = await gitExecutor('workspace.git.status', { rootPath: canonicalRoot }, { allowedRoots });
    const modifiedCount = (status.staged?.length || 0) + (status.unstaged?.length || 0) + (status.untracked?.length || 0);
    const warnings = [];
    if (modifiedCount > 0) warnings.push(`${modifiedCount} uncommitted/untracked file(s) in working tree.`);
    if (status.behind > 0) warnings.push(`Branch '${status.branch}' is behind '${status.upstream || 'upstream'}' by ${status.behind} commit(s).`);
    if (status.branch === 'HEAD') warnings.push('Repository is currently in detached HEAD state.');

    gitCheck = {
      status: warnings.length > 0 ? 'warn' : 'pass',
      summary: warnings.length > 0
        ? `Branch ${status.branch} (${modifiedCount} pending change${modifiedCount === 1 ? '' : 's'})`
        : `Clean on branch ${status.branch}`,
      warnings,
      details: {
        isGitRepo: true,
        branch: status.branch,
        upstream: status.upstream,
        ahead: status.ahead || 0,
        behind: status.behind || 0,
        dirtyCount: modifiedCount,
        clean: Boolean(status.clean)
      }
    };
  } catch (err) {
    const notRepo =
      err?.code === 'NOT_A_GIT_REPOSITORY' ||
      err?.code === 'GIT_ROOT_OUTSIDE_WORKSPACE' ||
      /not a git repository/i.test(err?.message || '');
    gitCheck = {
      status: notRepo ? 'warn' : 'fail',
      summary: notRepo ? 'Not initialized as a Git repository' : 'Git inspection failed',
      warnings: [notRepo ? 'Directory is not a Git repository; initialize Git for change tracking.' : (err?.message || 'Git check error.')],
      details: { isGitRepo: false }
    };
  }

  // 3. Dependencies Health
  const hasLockfile = Boolean(lockNpm || lockYarn || lockPnpm);
  const lockfileName = lockNpm ? 'package-lock.json' : (yarnName(lockYarn) || (lockPnpm ? 'pnpm-lock.yaml' : null));
  function yarnName(y) { return y ? 'yarn.lock' : null; }
  const hasNodeModules = Boolean(nodeModulesStat && nodeModulesStat.type === 'directory');
  const hasPythonManifest = Boolean(requirementsStat || pyprojectStat);

  let dependenciesCheck;
  if (pkgParseError) {
    dependenciesCheck = {
      status: 'fail',
      summary: 'Invalid package.json syntax',
      warnings: ['package.json could not be parsed as valid JSON.'],
      details: { manifest: 'package.json', parseError: true }
    };
  } else if (pkgJson) {
    const warnings = [];
    if (!hasLockfile) warnings.push('Missing lockfile (package-lock.json, yarn.lock, or pnpm-lock.yaml) for reproducible installs.');
    if (!hasNodeModules && (Object.keys(pkgJson.dependencies || {}).length > 0 || Object.keys(pkgJson.devDependencies || {}).length > 0)) {
      warnings.push('node_modules directory missing; dependencies may not be installed.');
    }
    const depCount = Object.keys(pkgJson.dependencies || {}).length;
    const devDepCount = Object.keys(pkgJson.devDependencies || {}).length;
    dependenciesCheck = {
      status: warnings.length > 0 ? 'warn' : 'pass',
      summary: `${depCount} prod / ${devDepCount} dev dependencies${lockfileName ? ` (${lockfileName})` : ''}`,
      warnings,
      details: {
        manifest: 'package.json',
        hasLockfile,
        lockfile: lockfileName,
        hasNodeModules,
        dependenciesCount: depCount,
        devDependenciesCount: devDepCount
      }
    };
  } else if (hasPythonManifest) {
    dependenciesCheck = {
      status: 'pass',
      summary: requirementsStat ? 'Python requirements.txt present' : 'Python pyproject.toml present',
      warnings: [],
      details: { manifest: requirementsStat ? 'requirements.txt' : 'pyproject.toml' }
    };
  } else {
    dependenciesCheck = {
      status: 'warn',
      summary: 'No dependency manifest detected',
      warnings: ['No package.json, requirements.txt, or pyproject.toml found in project root.'],
      details: { manifest: null }
    };
  }

  // 4. Build Health
  const scripts = (pkgJson && typeof pkgJson.scripts === 'object' && pkgJson.scripts) ? pkgJson.scripts : {};
  const buildScripts = Object.keys(scripts).filter((k) => k === 'build' || k.startsWith('build:'));
  const buildArtifacts = [
    distStat ? 'dist' : null,
    clientDistStat ? 'client/dist' : null,
    buildStat ? 'build' : null
  ].filter(Boolean);
  const hasBuildTooling = buildScripts.length > 0 || Boolean(tsConfigStat || viteConfigStat || clientViteStat);

  let buildCheck;
  if (hasBuildTooling) {
    const warnings = [];
    if (buildScripts.length === 0) {
      warnings.push('Build configuration detected, but no build script is defined in package.json.');
    } else if (buildArtifacts.length === 0) {
      warnings.push(`Build script(s) present (${buildScripts.join(', ')}), but build output directories (dist, client/dist, build) were not found.`);
    }
    buildCheck = {
      status: warnings.length > 0 ? 'warn' : 'pass',
      summary: buildArtifacts.length > 0
        ? `Build output present (${buildArtifacts.join(', ')})`
        : 'Build artifacts not found',
      warnings,
      details: {
        buildScripts,
        buildArtifacts,
        hasViteOrTsConfig: Boolean(tsConfigStat || viteConfigStat || clientViteStat)
      }
    };
  } else {
    buildCheck = {
      status: 'pass',
      summary: 'No dedicated build pipeline configured',
      warnings: [],
      details: { buildScripts: [], buildArtifacts: [] }
    };
  }

  // 5. Tests Health
  const testScript = typeof scripts.test === 'string' ? scripts.test.trim() : '';
  const isDefaultTestPlaceholder = testScript.toLowerCase().includes('no test specified');
  const testScan = typeof options.testScanner === 'function'
    ? await options.testScanner(canonicalRoot)
    : await countTestFilesBounded(canonicalRoot);

  const testWarnings = [];
  if (!testScript || isDefaultTestPlaceholder) {
    testWarnings.push('No active test script configured in package.json.');
  }
  if (testScan.testFiles === 0) {
    testWarnings.push('No test files (*.test.*, *.spec.*, tests/) detected inside bounded project scan.');
  }
  const testsCheck = {
    status: testWarnings.length > 0 ? 'warn' : 'pass',
    summary: testScan.testFiles > 0
      ? `${testScan.testFiles} test file(s) discovered`
      : 'No test files discovered',
    warnings: testWarnings,
    details: {
      hasTestScript: Boolean(testScript && !isDefaultTestPlaceholder),
      testFileCount: testScan.testFiles,
      scannedEntries: testScan.scannedEntries
    }
  };

  // 6. Environment Health (zero .env file reads)
  const gitignoreText = gitignoreRead?.content || '';
  const ignoresEnv = /(^|\r?\n)\s*\.env(\b|\/|\*|\.)/m.test(gitignoreText);
  const ignoresPrivateKeys = /\.(pem|key)\b/m.test(gitignoreText);
  const engineSpec = pkgJson?.engines?.node ? String(pkgJson.engines.node) : null;
  const nodeCompatible = satisfiesSimpleNodeEngine(engineSpec, process.version);

  const envWarnings = [];
  if (!gitignoreRead) {
    envWarnings.push('.gitignore file is missing; ensure local environment files are excluded from version control.');
  } else if (!ignoresEnv) {
    envWarnings.push('.gitignore does not explicitly ignore .env files.');
  }
  if (!envExampleStat) {
    envWarnings.push('No .env.example template found to document required environment variables.');
  }
  if (!nodeCompatible) {
    envWarnings.push(`Host Node.js ${process.version} does not satisfy package.json engines.node (${engineSpec}).`);
  }

  const environmentCheck = {
    status: envWarnings.length > 0 ? 'warn' : 'pass',
    summary: envWarnings.length > 0
      ? `Node ${process.version} (${envWarnings.length} hygiene notice${envWarnings.length === 1 ? '' : 's'})`
      : `Node ${process.version} & .gitignore env hygiene OK`,
    warnings: envWarnings,
    details: {
      nodeVersion: process.version,
      requiredEngine: engineSpec,
      nodeCompatible,
      hasGitignore: Boolean(gitignoreRead),
      ignoresEnv,
      hasEnvExample: Boolean(envExampleStat)
    }
  };

  // 7. Static Host Security Hygiene (Gateway merges Policy/Rakshak/Activity telemetry)
  const staticSecurityWarnings = [];
  if (!ignoresEnv) staticSecurityWarnings.push('.env exclusion rule missing from .gitignore.');
  if (!ignoresPrivateKeys) staticSecurityWarnings.push('Private key extensions (*.pem / *.key) not explicitly ignored in .gitignore.');
  if (!hasLockfile && pkgJson) staticSecurityWarnings.push('No dependency integrity lockfile present.');

  return {
    rootPath: canonicalRoot,
    checks: {
      git: gitCheck,
      dependencies: dependenciesCheck,
      build: buildCheck,
      tests: testsCheck,
      environment: environmentCheck,
      securityStatic: {
        status: staticSecurityWarnings.length > 0 ? 'warn' : 'pass',
        warnings: staticSecurityWarnings,
        details: {
          hasLockfile,
          ignoresEnv,
          ignoresPrivateKeys
        }
      }
    },
    collectedAt: new Date().toISOString()
  };
}

async function executeProjectCapability(capability, params = {}, options = {}) {
  if (capability === 'project.health.read') {
    return await inspectProjectHealth(params, options);
  }
  const err = new Error(`Unsupported project capability: ${capability}`);
  err.status = 400;
  err.code = 'UNSUPPORTED_PROJECT_CAPABILITY';
  throw err;
}

module.exports = {
  inspectProjectHealth,
  executeProjectCapability,
  countTestFilesBounded,
  satisfiesSimpleNodeEngine
};
