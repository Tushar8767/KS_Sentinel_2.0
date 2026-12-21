/**
 * KS Sentinel 2.0 — Local Sentinel Agent Filesystem Provider Tests
 * Module 7A + SEC-PATH-01 & SEC-PATH-02
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const {
  resolveSafePath,
  listDirectory,
  statPath,
  readFileContent,
  executeFileCapability,
  MAX_PREVIEW_BYTES,
  DEFAULT_DIR_LIMIT,
  MAX_DIR_LIMIT
} = require('../src/filesystem/fileProvider');
const { CapabilityRegistry, FILE_CAPABILITIES } = require('../src/capabilities');

test('Agent Filesystem Provider & Capability Tests (Module 7A + Path Security)', async (t) => {
  const parentTemp = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-sentinel-test-fs-'));
  const testRoot = path.join(parentTemp, 'sandbox-root');
  const outsideRoot = path.join(parentTemp, 'outside-root');
  const opts = { allowedRoots: [testRoot] };

  fs.mkdirSync(path.join(testRoot, 'src'), { recursive: true });
  fs.mkdirSync(path.join(testRoot, 'docs'), { recursive: true });
  fs.mkdirSync(path.join(testRoot, 'empty-dir'), { recursive: true });
  fs.mkdirSync(outsideRoot, { recursive: true });

  fs.writeFileSync(path.join(testRoot, 'package.json'), JSON.stringify({ name: 'sandbox-test', version: '1.0.0' }, null, 2));
  fs.writeFileSync(path.join(testRoot, 'README.md'), '# Sandbox Test Repository\nSecure read-only testing.');
  fs.writeFileSync(path.join(testRoot, 'src', 'index.js'), 'console.log("Hello from sandbox");\n');
  fs.writeFileSync(path.join(testRoot, 'docs', 'guide.txt'), 'Step 1: Read-only access.\n');
  fs.writeFileSync(path.join(outsideRoot, 'outside-secret.txt'), 'do not expose');

  const largeFilePath = path.join(testRoot, 'large_file.txt');
  const largeBuffer = Buffer.alloc(MAX_PREVIEW_BYTES + 1024, 'A');
  fs.writeFileSync(largeFilePath, largeBuffer);

  t.after(() => {
    try {
      fs.rmSync(parentTemp, { recursive: true, force: true });
    } catch {
      // Ignore cleanup error
    }
  });

  await t.test('Capability Registry: Registers Module 7A filesystem capabilities', () => {
    const registry = new CapabilityRegistry();
    registry.registerFileCapabilities();

    assert.equal(registry.count, 4);
    assert.equal(registry.hasCapability('workspace.file.list'), true);
    assert.equal(registry.hasCapability('workspace.file.stat'), true);
    assert.equal(registry.hasCapability('workspace.file.read'), true);
    assert.equal(FILE_CAPABILITIES.length, 3);
  });

  await t.test('ALLOWED_WORKSPACE_ROOTS: Fails closed when empty and blocks outside or drive roots', () => {
    assert.throws(() => {
      resolveSafePath('', testRoot, { allowedRoots: [] });
    }, (err) => err.status === 403 && err.code === 'WORKSPACE_ROOTS_NOT_CONFIGURED');

    assert.throws(() => {
      resolveSafePath('', outsideRoot, opts);
    }, (err) => err.status === 403 && err.code === 'WORKSPACE_ROOT_NOT_ALLOWED');

    const driveRoot = process.platform === 'win32' ? 'C:\\' : '/';
    assert.throws(() => {
      resolveSafePath('', driveRoot, { allowedRoots: [driveRoot, testRoot] });
    }, (err) => err.status === 403);
  });

  await t.test('resolveSafePath: Valid subpaths resolve inside root', () => {
    const p1 = resolveSafePath('', testRoot, opts);
    assert.equal(p1.toLowerCase(), fs.realpathSync(testRoot).toLowerCase());

    const p2 = resolveSafePath('.', testRoot, opts);
    assert.equal(p2.toLowerCase(), fs.realpathSync(testRoot).toLowerCase());

    const p3 = resolveSafePath('src', testRoot, opts);
    assert.equal(p3.toLowerCase(), path.join(fs.realpathSync(testRoot), 'src').toLowerCase());

    const p4 = resolveSafePath('src/index.js', testRoot, opts);
    assert.equal(p4.toLowerCase(), path.join(fs.realpathSync(testRoot), 'src', 'index.js').toLowerCase());
  });

  await t.test('resolveSafePath: Blocks directory traversal attempts (.. and ..\\)', () => {
    assert.throws(() => {
      resolveSafePath('../', testRoot, opts);
    }, (err) => err.status === 403);

    assert.throws(() => {
      resolveSafePath('../../etc/passwd', testRoot, opts);
    }, (err) => err.status === 403);

    assert.throws(() => {
      resolveSafePath('..\\..\\Windows\\System32', testRoot, opts);
    }, (err) => err.status === 403);

    assert.throws(() => {
      resolveSafePath('src/../../Windows/System32', testRoot, opts);
    }, (err) => err.status === 403);
  });

  await t.test('resolveSafePath: Blocks absolute external paths', () => {
    const externalPath = process.platform === 'win32' ? 'C:\\Windows\\System32' : '/etc/shadow';
    assert.throws(() => {
      resolveSafePath(externalPath, testRoot, opts);
    }, (err) => err.status === 403);
  });

  await t.test('resolveSafePath: Blocks UNC paths, null bytes, NTFS ADS, and reserved device names', () => {
    assert.throws(() => {
      resolveSafePath('\\\\evil-host\\share\\file.txt', testRoot, opts);
    }, (err) => err.status === 400);

    assert.throws(() => {
      resolveSafePath('src\0/index.js', testRoot, opts);
    }, (err) => err.status === 400);

    assert.throws(() => {
      resolveSafePath('README.md:$DATA', testRoot, opts);
    }, (err) => err.status === 403);

    if (process.platform === 'win32') {
      assert.throws(() => {
        resolveSafePath('src/CON.txt', testRoot, opts);
      }, (err) => err.status === 403);
    }
  });

  await t.test('resolveSafePath: Blocks URL-encoded traversal attempts', () => {
    assert.throws(() => {
      resolveSafePath('%2e%2e%2fsecret.txt', testRoot, opts);
    }, (err) => err.status === 403);

    assert.throws(() => {
      resolveSafePath('%2e%2e%5csecret.txt', testRoot, opts);
    }, (err) => err.status === 403);
  });

  await t.test('listDirectory: Returns sorted items with directories first', async () => {
    const res = await listDirectory('', testRoot, opts);
    assert.ok(res.root);
    assert.equal(res.currentPath, '/');
    assert.ok(Array.isArray(res.items));
    assert.equal(res.offset, 0);
    assert.equal(res.limit, DEFAULT_DIR_LIMIT);
    assert.equal(typeof res.total, 'number');
    assert.equal(res.truncated, false);

    const dirIndices = res.items.map((it, idx) => it.type === 'directory' ? idx : -1).filter(i => i >= 0);
    const fileIndices = res.items.map((it, idx) => it.type === 'file' ? idx : -1).filter(i => i >= 0);

    if (dirIndices.length && fileIndices.length) {
      assert.ok(Math.max(...dirIndices) < Math.min(...fileIndices));
    }

    const itemNames = res.items.map(i => i.name);
    assert.ok(itemNames.includes('src'));
    assert.ok(itemNames.includes('package.json'));
    assert.ok(itemNames.includes('README.md'));
  });

  await t.test('listDirectory: Subfolder listing returns relative currentPath', async () => {
    const res = await listDirectory('src', testRoot, opts);
    assert.equal(res.currentPath, '/src');
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].name, 'index.js');
    assert.equal(res.items[0].type, 'file');
    assert.equal(res.items[0].extension, '.js');
  });

  await t.test('listDirectory: Fails on non-existent directory with 404', async () => {
    await assert.rejects(
      () => listDirectory('non-existent-subfolder', testRoot, opts),
      (err) => err.status === 404
    );
  });

  await t.test('statPath: Returns sanitized file and directory metadata', async () => {
    const fileMeta = await statPath('package.json', testRoot, opts);
    assert.equal(fileMeta.name, 'package.json');
    assert.equal(fileMeta.type, 'file');
    assert.equal(fileMeta.extension, '.json');
    assert.ok(fileMeta.size > 0);
    assert.ok(fileMeta.modifiedAt);
    assert.equal(fileMeta.relativePath, '/package.json');

    const dirMeta = await statPath('src', testRoot, opts);
    assert.equal(dirMeta.name, 'src');
    assert.equal(dirMeta.type, 'directory');
    assert.equal(dirMeta.relativePath, '/src');

    await assert.rejects(
      () => statPath('missing-file.txt', testRoot, opts),
      (err) => err.status === 404
    );
  });

  await t.test('readFileContent: Reads text file preview correctly', async () => {
    const content = await readFileContent('README.md', testRoot, MAX_PREVIEW_BYTES, opts);
    assert.equal(content.name, 'README.md');
    assert.equal(content.extension, '.md');
    assert.equal(content.relativePath, '/README.md');
    assert.ok(content.content.includes('# Sandbox Test Repository'));
  });

  await t.test('readFileContent: Rejects oversized files with status 413', async () => {
    await assert.rejects(
      () => readFileContent('large_file.txt', testRoot, MAX_PREVIEW_BYTES, opts),
      (err) => err.status === 413 && err.message.includes('too large')
    );
  });

  await t.test('readFileContent: Rejects reading directory content with status 400', async () => {
    await assert.rejects(
      () => readFileContent('src', testRoot, MAX_PREVIEW_BYTES, opts),
      (err) => err.status === 400
    );
  });

  await t.test('Symlink/Junction escape defense: Omits external links from listDirectory and rejects stat/read', async () => {
    let linkName = null;
    let isDirLink = false;
    try {
      linkName = 'escape-link.txt';
      fs.symlinkSync(path.join(outsideRoot, 'outside-secret.txt'), path.join(testRoot, linkName));
    } catch {
      try {
        linkName = 'escape-dir';
        isDirLink = true;
        fs.symlinkSync(outsideRoot, path.join(testRoot, linkName), 'junction');
      } catch {
        linkName = null;
      }
    }

    if (!linkName) return; // Skip only if OS forbids both symlinks and junctions

    const listed = await listDirectory('', testRoot, opts);
    assert.equal(listed.items.some((it) => it.name === linkName), false);

    await assert.rejects(
      () => statPath(linkName, testRoot, opts),
      (err) => err.status === 403
    );

    const readTarget = isDirLink ? `${linkName}/outside-secret.txt` : linkName;
    await assert.rejects(
      () => readFileContent(readTarget, testRoot, MAX_PREVIEW_BYTES, opts),
      (err) => err.status === 403
    );
  });

  await t.test('SEC-FILE-01: Blocks .env, keys, credentials, and .git while preserving ordinary project files', async () => {
    fs.mkdirSync(path.join(testRoot, '.git'), { recursive: true });
    fs.writeFileSync(path.join(testRoot, '.git', 'config'), '[core]\n');
    fs.writeFileSync(path.join(testRoot, '.env'), 'SECRET=topsecret\n');
    fs.writeFileSync(path.join(testRoot, '.env.local'), 'LOCAL_SECRET=123\n');
    fs.writeFileSync(path.join(testRoot, '.env.example'), 'SECRET=\n');
    fs.writeFileSync(path.join(testRoot, '.gitignore'), 'node_modules/\n');
    fs.writeFileSync(path.join(testRoot, 'server.key'), 'PRIVATE KEY');
    fs.writeFileSync(path.join(testRoot, 'cert.pem'), 'PEM DATA');
    fs.writeFileSync(path.join(testRoot, 'id_rsa'), 'SSH PRIVATE KEY');
    fs.writeFileSync(path.join(testRoot, 'credentials.json'), '{"token":"abc"}');
    fs.writeFileSync(path.join(testRoot, '.npmrc'), '//registry.npmjs.org/:_authToken=secret');

    const listed = await listDirectory('', testRoot, opts);
    const names = listed.items.map((i) => i.name);

    // Sensitive entries hidden from directory listing
    for (const blocked of ['.git', '.env', '.env.local', 'server.key', 'cert.pem', 'id_rsa', 'credentials.json', '.npmrc']) {
      assert.equal(names.includes(blocked), false, `${blocked} must be omitted from listDirectory`);
    }

    // Ordinary project files remain visible & readable
    assert.ok(names.includes('.env.example'));
    assert.ok(names.includes('.gitignore'));
    assert.ok(names.includes('package.json'));

    const envExample = await readFileContent('.env.example', testRoot, MAX_PREVIEW_BYTES, opts);
    assert.ok(envExample.content.includes('SECRET='));
    const gitignore = await readFileContent('.gitignore', testRoot, MAX_PREVIEW_BYTES, opts);
    assert.ok(gitignore.content.includes('node_modules'));

    // Sensitive files/dirs rejected with 403 on list, stat, and read
    await assert.rejects(() => listDirectory('.git', testRoot, opts), (e) => e.status === 403);
    for (const blockedPath of ['.env', '.env.local', '.git/config', 'server.key', 'cert.pem', 'id_rsa', 'credentials.json', '.npmrc']) {
      await assert.rejects(() => statPath(blockedPath, testRoot, opts), (e) => e.status === 403, `statPath must block ${blockedPath}`);
      await assert.rejects(() => readFileContent(blockedPath, testRoot, MAX_PREVIEW_BYTES, opts), (e) => e.status === 403, `readFileContent must block ${blockedPath}`);
    }
  });

  await t.test('SEC-FILE-01 correction: Allows legitimate security/system source folders while blocking .envrc case-insensitively', async () => {
    fs.mkdirSync(path.join(testRoot, 'src', 'security'), { recursive: true });
    fs.mkdirSync(path.join(testRoot, 'src', 'system'), { recursive: true });
    fs.mkdirSync(path.join(testRoot, '.ssh'), { recursive: true });
    fs.mkdirSync(path.join(testRoot, '.aws'), { recursive: true });
    fs.writeFileSync(path.join(testRoot, 'src', 'security', 'authService.js'), 'module.exports = { ok: true };\n');
    fs.writeFileSync(path.join(testRoot, 'src', 'system', 'health.js'), 'module.exports = { healthy: true };\n');
    fs.writeFileSync(path.join(testRoot, '.envrc'), 'export SECRET_TOKEN=should_not_leak\n');
    fs.writeFileSync(path.join(testRoot, 'src', '.ENVRC'), 'export NESTED_TOKEN=hidden\n');
    fs.writeFileSync(path.join(testRoot, '.ssh', 'id_ed25519'), 'OPENSSH PRIVATE KEY');
    fs.writeFileSync(path.join(testRoot, '.aws', 'credentials'), '[default]\naws_secret=123');

    const srcList = await listDirectory('src', testRoot, opts);
    const srcNames = srcList.items.map((i) => i.name);
    assert.ok(srcNames.includes('security'));
    assert.ok(srcNames.includes('system'));
    assert.equal(srcNames.includes('.ENVRC'), false);

    const rootList = await listDirectory('', testRoot, opts);
    const rootNames = rootList.items.map((i) => i.name);
    assert.equal(rootNames.includes('.envrc'), false);
    assert.equal(rootNames.includes('.ssh'), false);
    assert.equal(rootNames.includes('.aws'), false);

    const secFile = await readFileContent('src/security/authService.js', testRoot, MAX_PREVIEW_BYTES, opts);
    assert.ok(secFile.content.includes('ok: true'));
    const sysStat = await statPath('src/system/health.js', testRoot, opts);
    assert.equal(sysStat.name, 'health.js');
    const sysFile = await readFileContent('src/system/health.js', testRoot, MAX_PREVIEW_BYTES, opts);
    assert.ok(sysFile.content.includes('healthy: true'));

    for (const blocked of ['.envrc', 'src/.ENVRC', 'src/.envrc', '.ssh/id_ed25519', '.aws/credentials']) {
      await assert.rejects(() => statPath(blocked, testRoot, opts), (e) => e.status === 403 && e.code === 'SENSITIVE_FILE_BLOCKED', `statPath must block ${blocked}`);
      await assert.rejects(() => readFileContent(blocked, testRoot, MAX_PREVIEW_BYTES, opts), (e) => e.status === 403 && e.code === 'SENSITIVE_FILE_BLOCKED', `readFileContent must block ${blocked}`);
    }
  });

  await t.test('P2-1: Bounded directory pagination, sensitive exclusion from totals, and invalid param rejection', async () => {
    const pagedDir = path.join(testRoot, 'many_files');
    fs.mkdirSync(pagedDir, { recursive: true });
    // Create 135 regular files + 3 sensitive files + 1 directory
    fs.mkdirSync(path.join(pagedDir, 'aaa_dir'), { recursive: true });
    fs.writeFileSync(path.join(pagedDir, '.env'), 'HIDDEN=1');
    fs.writeFileSync(path.join(pagedDir, '.envrc'), 'HIDDEN=2');
    fs.writeFileSync(path.join(pagedDir, 'secret.key'), 'HIDDEN=3');
    for (let i = 0; i < 135; i++) {
      fs.writeFileSync(path.join(pagedDir, `file_${String(i).padStart(3, '0')}.txt`), `row ${i}`);
    }

    // Default limit=100, offset=0 -> total=136 (1 dir + 135 files; 3 sensitive files excluded)
    const page1 = await listDirectory('many_files', testRoot, opts);
    assert.equal(page1.total, 136);
    assert.equal(page1.limit, DEFAULT_DIR_LIMIT);
    assert.equal(page1.offset, 0);
    assert.equal(page1.truncated, true);
    assert.equal(page1.items.length, 100);
    assert.equal(page1.items[0].name, 'aaa_dir');
    assert.equal(page1.items[1].name, 'file_000.txt');

    // Second page: offset=100 -> 36 items, truncated=false
    const page2 = await listDirectory('many_files', testRoot, { ...opts, offset: 100, limit: 100 });
    assert.equal(page2.total, 136);
    assert.equal(page2.offset, 100);
    assert.equal(page2.items.length, 36);
    assert.equal(page2.truncated, false);
    assert.equal(page2.items[35].name, 'file_134.txt');

    // Invalid pagination params rejected with 400
    for (const badOpts of [
      { offset: -1 },
      { limit: 0 },
      { limit: -5 },
      { limit: MAX_DIR_LIMIT + 1 },
      { limit: 'abc' },
      { offset: 1.5 }
    ]) {
      await assert.rejects(
        () => listDirectory('many_files', testRoot, { ...opts, ...badOpts }),
        (err) => err.status === 400 && err.code === 'INVALID_PAGINATION'
      );
    }
  });

  await t.test('P2-1: Descriptor-based file read handles concurrent replacement/growth safely and does not leak handles', async () => {
    const swapTarget = path.join(testRoot, 'swap_test.txt');
    fs.writeFileSync(swapTarget, 'short');

    // Case 1: Replaced before open with a larger file exceeding maxBytes=32
    await assert.rejects(
      () => readFileContent('swap_test.txt', testRoot, 32, {
        ...opts,
        _beforeOpenHook: async (realTarget) => {
          await fs.promises.writeFile(realTarget, 'X'.repeat(64));
        }
      }),
      (err) => err.status === 413
    );

    // Case 2: Replaced before open with a directory -> rejected cleanly with 400
    const dirSwapTarget = path.join(testRoot, 'dir_swap.txt');
    fs.writeFileSync(dirSwapTarget, 'initial');
    await assert.rejects(
      () => readFileContent('dir_swap.txt', testRoot, 1024, {
        ...opts,
        _beforeOpenHook: async (realTarget) => {
          await fs.promises.rm(realTarget);
          await fs.promises.mkdir(realTarget);
        }
      }),
      (err) => err.status === 400
    );

    // Case 3: Unlinked before open -> rejected cleanly with 404 (still removable on Windows, proving no leaked FD)
    const goneTarget = path.join(testRoot, 'gone_swap.txt');
    fs.writeFileSync(goneTarget, 'initial');
    await assert.rejects(
      () => readFileContent('gone_swap.txt', testRoot, 1024, {
        ...opts,
        _beforeOpenHook: async (realTarget) => {
          await fs.promises.rm(realTarget);
        }
      }),
      (err) => err.status === 404
    );

    // Case 4: Successful concurrent descriptor reads release handles (file remains unlinked cleanly on Windows)
    const tempReadFile = path.join(testRoot, 'concurrent_read.txt');
    fs.writeFileSync(tempReadFile, 'concurrent-ok');
    const reads = await Promise.all([
      readFileContent('concurrent_read.txt', testRoot, MAX_PREVIEW_BYTES, opts),
      readFileContent('concurrent_read.txt', testRoot, MAX_PREVIEW_BYTES, opts),
      statPath('concurrent_read.txt', testRoot, opts)
    ]);
    assert.equal(reads[0].content, 'concurrent-ok');
    assert.equal(reads[1].content, 'concurrent-ok');
    assert.equal(reads[2].size, 13);
    fs.rmSync(tempReadFile); // Fails on Windows with EBUSY if any descriptor remained open
  });

  await t.test('executeFileCapability: Dispatches supported capabilities', async () => {
    const listRes = await executeFileCapability('workspace.file.list', { rootPath: testRoot, subPath: 'src' }, opts);
    assert.equal(listRes.currentPath, '/src');

    const statRes = await executeFileCapability('workspace.file.stat', { rootPath: testRoot, filePath: 'README.md' }, opts);
    assert.equal(statRes.name, 'README.md');

    const readRes = await executeFileCapability('workspace.file.read', { rootPath: testRoot, filePath: 'src/index.js' }, opts);
    assert.ok(readRes.content.includes('Hello from sandbox'));

    await assert.rejects(async () => {
      await executeFileCapability('workspace.file.unknown', { rootPath: testRoot }, opts);
    }, (err) => err.status === 400);
  });
});
