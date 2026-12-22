/**
 * KS Sentinel 2.0 — Agent Project Health Provider Tests
 * Module 16: Project Health
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const { CapabilityRegistry, PROJECT_CAPABILITIES } = require('../src/capabilities');
const { GrantVerifier, isReadOnlyCapability } = require('../src/security/grantVerifier');
const { inspectProjectHealth, executeProjectCapability } = require('../src/project/projectHealthProvider');

test('Module 16: Agent ProjectHealthProvider Diagnostics & Security', async (t) => {
  await t.test('CapabilityRegistry keeps default count=1 and GrantVerifier treats project.health.read as read-only', () => {
    const baseReg = new CapabilityRegistry();
    assert.equal(baseReg.count, 1);

    const projReg = new CapabilityRegistry({ includeProjectCapabilities: true });
    assert.equal(projReg.count, 1 + PROJECT_CAPABILITIES.length);
    assert.equal(projReg.hasCapability('project.health.read'), true);
    assert.equal(isReadOnlyCapability('project.health.read'), true);

    const verifier = new GrantVerifier('test-agent-secret-32chars-min!', { expectedAgentId: 'proj-ag' });
    const res = verifier.assertGrantForCapability('project.health.read', {}, null);
    assert.equal(res.ok, true);
    assert.equal(res.readOnly, true);
  });

  await t.test('Inspects healthy project cleanly and NEVER reads or leaks .env secret contents', async () => {
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proj-health-ok-'));
    const projDir = path.join(wsRoot, 'healthy-app');
    try {
      fs.mkdirSync(path.join(projDir, 'node_modules'), { recursive: true });
      fs.mkdirSync(path.join(projDir, 'dist'), { recursive: true });
      fs.mkdirSync(path.join(projDir, 'tests'), { recursive: true });

      fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({
        name: 'healthy-app',
        version: '1.0.0',
        scripts: { build: 'vite build', test: 'node --test tests/*.test.js' },
        dependencies: { express: '^4.21.2' }
      }, null, 2));
      fs.writeFileSync(path.join(projDir, 'package-lock.json'), '{}');
      fs.writeFileSync(path.join(projDir, '.gitignore'), '.env\nnode_modules/\n*.pem\n*.key\n');
      fs.writeFileSync(path.join(projDir, '.env.example'), 'PORT=5000\n');
      fs.writeFileSync(path.join(projDir, '.env'), 'SUPER_SECRET_TOKEN=must_never_leak_anywhere\n');
      fs.writeFileSync(path.join(projDir, 'tests', 'app.test.js'), '// test placeholder\n');

      execFileSync('git', ['init'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Sentinel Test'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['add', '.gitignore', '.env.example', 'package.json', 'package-lock.json', 'tests/app.test.js'], { cwd: projDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'init'], { cwd: projDir, stdio: 'ignore' });

      const report = await inspectProjectHealth({ rootPath: projDir }, { allowedRoots: [wsRoot] });
      assert.equal(report.checks.git.status, 'pass');
      assert.equal(report.checks.dependencies.status, 'pass');
      assert.equal(report.checks.build.status, 'pass');
      assert.equal(report.checks.tests.status, 'pass');
      assert.equal(report.checks.tests.details.testFileCount, 1);
      assert.equal(report.checks.environment.status, 'pass');
      assert.equal(report.checks.securityStatic.warnings.length, 0);

      const serialized = JSON.stringify(report);
      assert.ok(!serialized.includes('SUPER_SECRET_TOKEN'));
      assert.ok(!serialized.includes('must_never_leak_anywhere'));
    } finally {
      fs.rmSync(wsRoot, { recursive: true, force: true });
    }
  });

  await t.test('Flags warnings for missing lockfile, missing build artifacts, missing tests, and missing .gitignore rules', async () => {
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proj-health-warn-'));
    const projDir = path.join(wsRoot, 'warn-app');
    try {
      fs.mkdirSync(projDir, { recursive: true });
      fs.writeFileSync(path.join(projDir, 'package.json'), JSON.stringify({
        name: 'warn-app',
        scripts: { build: 'vite build', test: 'echo "Error: no test specified" && exit 1' },
        dependencies: { react: '^18.0.0' }
      }));

      const report = await inspectProjectHealth({ rootPath: projDir }, { allowedRoots: [wsRoot] });
      assert.equal(report.checks.git.status, 'warn');
      assert.equal(report.checks.dependencies.status, 'warn');
      assert.equal(report.checks.build.status, 'warn');
      assert.equal(report.checks.tests.status, 'warn');
      assert.equal(report.checks.environment.status, 'warn');
      assert.ok(report.checks.securityStatic.warnings.length >= 2);
    } finally {
      fs.rmSync(wsRoot, { recursive: true, force: true });
    }
  });

  await t.test('Blocks paths outside ALLOWED_WORKSPACE_ROOTS and rejects unknown project capabilities', async () => {
    const allowedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proj-allowed-'));
    const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proj-outside-'));
    try {
      await assert.rejects(
        () => executeProjectCapability('project.health.read', { rootPath: outsideDir }, { allowedRoots: [allowedDir] }),
        (err) => err.status === 403 && err.code === 'WORKSPACE_ROOT_NOT_ALLOWED'
      );

      await assert.rejects(
        () => executeProjectCapability('project.exec.build', { rootPath: allowedDir }, { allowedRoots: [allowedDir] }),
        (err) => err.status === 400 && err.code === 'UNSUPPORTED_PROJECT_CAPABILITY'
      );
    } finally {
      fs.rmSync(allowedDir, { recursive: true, force: true });
      fs.rmSync(outsideDir, { recursive: true, force: true });
    }
  });
});
