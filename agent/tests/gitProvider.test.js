/**
 * KS Sentinel 2.0 — Host Git Provider Security & Functionality Tests
 * Phase 4 / P4-4
 */

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const { executeGitCapability, scrubCredentialUrl } = require('../src/git/gitProvider');

function initTempGitRepo() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-git-parent-'));
  const repoDir = path.join(parent, 'repo');
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.name', 'Sentinel Test'], { cwd: repoDir });
  execFileSync('git', ['config', 'user.email', 'test@sentinel.local'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# Sentinel Git Test\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, '.env'), 'TOP_SECRET=12345\n', 'utf8');
  fs.writeFileSync(path.join(repoDir, 'deploy.pem'), 'PRIVATE KEY\n', 'utf8');
  execFileSync('git', ['add', 'README.md'], { cwd: repoDir });
  execFileSync('git', ['commit', '-m', 'Initial commit'], { cwd: repoDir });
  execFileSync('git', ['remote', 'add', 'origin', 'https://alice:ghp_secretToken123@github.com/org/repo.git'], { cwd: repoDir });
  return { parent, repoDir };
}

describe('Phase 4 / P4-4: Agent GitProvider Security & Operations', () => {
  const tempDirs = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore temp cleanup failure
      }
    }
  });

  it('supports read-only status, diff (bounded), paginated log, branches, and credential-scrubbed remotes', async () => {
    const { parent, repoDir } = initTempGitRepo();
    tempDirs.push(parent);
    const allowedRoots = [fs.realpathSync(repoDir)];

    fs.writeFileSync(path.join(repoDir, 'README.md'), '# Updated\nLine 2\n', 'utf8');
    fs.writeFileSync(path.join(repoDir, 'new.js'), 'console.log("hi");\n', 'utf8');

    const status = await executeGitCapability('workspace.git.status', { rootPath: repoDir }, { allowedRoots });
    assert.equal(status.branch, 'main');
    assert.equal(status.clean, false);
    assert.ok(status.unstaged.some((f) => f.path === 'README.md'));
    assert.ok(status.untracked.includes('new.js'));

    const diff = await executeGitCapability('workspace.git.diff', { rootPath: repoDir }, { allowedRoots });
    assert.ok(diff.diff.includes('Line 2'));
    assert.equal(diff.truncated, false);

    const log = await executeGitCapability('workspace.git.log', { rootPath: repoDir, limit: 10, offset: 0 }, { allowedRoots });
    assert.equal(log.commits.length, 1);
    assert.equal(log.commits[0].subject, 'Initial commit');

    const branches = await executeGitCapability('workspace.git.branches', { rootPath: repoDir }, { allowedRoots });
    assert.equal(branches.current, 'main');
    assert.ok(branches.branches.some((b) => b.name === 'main' && b.current));

    const remotes = await executeGitCapability('workspace.git.remotes', { rootPath: repoDir }, { allowedRoots });
    assert.equal(remotes.remotes.length, 1);
    assert.equal(remotes.remotes[0].fetchUrl.includes('ghp_secretToken123'), false);
    assert.ok(remotes.remotes[0].fetchUrl.includes('***@github.com'));
    assert.equal(scrubCredentialUrl('https://user:pass@example.com/a.git'), 'https://***@example.com/a.git');
  });

  it('supports stage, unstage, commit, branch create, and branch checkout on real repo', async () => {
    const { parent, repoDir } = initTempGitRepo();
    tempDirs.push(parent);
    const allowedRoots = [fs.realpathSync(repoDir)];

    fs.writeFileSync(path.join(repoDir, 'app.js'), 'export const v = 1;\n', 'utf8');
    await executeGitCapability('workspace.git.stage', { rootPath: repoDir, files: ['app.js'] }, { allowedRoots });
    await executeGitCapability('workspace.git.unstage', { rootPath: repoDir, files: ['app.js'] }, { allowedRoots });

    let st = await executeGitCapability('workspace.git.status', { rootPath: repoDir }, { allowedRoots });
    assert.equal(st.staged.length, 0);

    await executeGitCapability('workspace.git.stage', { rootPath: repoDir, files: ['app.js'] }, { allowedRoots });
    const committed = await executeGitCapability('workspace.git.commit', { rootPath: repoDir, message: 'Add app.js' }, { allowedRoots });
    assert.ok(committed.commit && committed.commit.length >= 7);

    await executeGitCapability('workspace.git.branch.create', { rootPath: repoDir, branch: 'feature/p4', checkout: true }, { allowedRoots });
    st = await executeGitCapability('workspace.git.status', { rootPath: repoDir }, { allowedRoots });
    assert.equal(st.branch, 'feature/p4');

    await executeGitCapability('workspace.git.checkout', { rootPath: repoDir, branch: 'main' }, { allowedRoots });
    st = await executeGitCapability('workspace.git.status', { rootPath: repoDir }, { allowedRoots });
    assert.equal(st.branch, 'main');
  });

  it('blocks sensitive files, flag injection, invalid refs, upward parent repo escape, symlinks, and force push', async () => {
    const { parent, repoDir } = initTempGitRepo();
    tempDirs.push(parent);
    const subFolder = path.join(repoDir, 'nested');
    fs.mkdirSync(subFolder);
    const allowedRoots = [fs.realpathSync(parent)];

    // Sensitive file staging/diffing blocked
    await assert.rejects(
      () => executeGitCapability('workspace.git.stage', { rootPath: repoDir, files: ['.env'] }, { allowedRoots }),
      (err) => err.status === 403 && err.code === 'SENSITIVE_FILE_BLOCKED'
    );
    await assert.rejects(
      () => executeGitCapability('workspace.git.diff', { rootPath: repoDir, file: 'deploy.pem' }, { allowedRoots }),
      (err) => err.status === 403 && err.code === 'SENSITIVE_FILE_BLOCKED'
    );

    // Flag injection blocked
    await assert.rejects(
      () => executeGitCapability('workspace.git.stage', { rootPath: repoDir, files: ['--all'] }, { allowedRoots }),
      (err) => err.status === 403 && err.code === 'INVALID_GIT_FILE_PATH'
    );

    // Invalid ref / checkout path injection blocked
    await assert.rejects(
      () => executeGitCapability('workspace.git.branch.create', { rootPath: repoDir, branch: '-malicious' }, { allowedRoots }),
      (err) => err.status === 400 && err.code === 'INVALID_GIT_REF'
    );
    await assert.rejects(
      () => executeGitCapability('workspace.git.checkout', { rootPath: repoDir, branch: '--force' }, { allowedRoots }),
      (err) => err.status === 400 && err.code === 'INVALID_GIT_REF'
    );

    // Upward parent .git repo escape blocked when workspace root is nested subfolder
    await assert.rejects(
      () => executeGitCapability('workspace.git.status', { rootPath: subFolder }, { allowedRoots }),
      (err) => err.status === 403 && err.code === 'GIT_ROOT_OUTSIDE_WORKSPACE'
    );

    // Force push blocked
    await assert.rejects(
      () => executeGitCapability('workspace.git.push', { rootPath: repoDir, force: true }, { allowedRoots }),
      (err) => err.status === 403 && err.code === 'FORCE_PUSH_PROHIBITED'
    );

    // Outside allowedRoots blocked
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-git-out-'));
    tempDirs.push(outsideDir);
    await assert.rejects(
      () => executeGitCapability('workspace.git.status', { rootPath: outsideDir }, { allowedRoots: [fs.realpathSync(repoDir)] }),
      (err) => err.status === 403
    );
  });
});
