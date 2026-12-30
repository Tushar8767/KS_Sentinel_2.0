/**
 * KS Sentinel 2.0 — Agent Snapshot & Recovery Provider Tests
 * Module 17: Snapshots / Recovery
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { CapabilityRegistry, SNAPSHOT_CAPABILITIES } = require('../src/capabilities');
const { GrantVerifier, isReadOnlyCapability } = require('../src/security/grantVerifier');
const {
  executeSnapshotCapability,
  createSnapshot,
  listSnapshots,
  diffSnapshot,
  keepSnapshot,
  rollbackSnapshot,
  deleteSnapshot
} = require('../src/project/snapshotProvider');

test('Module 17: Agent SnapshotProvider Security, Integrity & Rollback', async (t) => {
  await t.test('CapabilityRegistry & GrantVerifier require signed grants for create/keep/delete/rollback only', () => {
    const baseReg = new CapabilityRegistry();
    assert.equal(baseReg.count, 1);

    const snapReg = new CapabilityRegistry({ includeSnapshotCapabilities: true });
    assert.equal(snapReg.count, 1 + SNAPSHOT_CAPABILITIES.length);

    assert.equal(isReadOnlyCapability('workspace.snapshot.list'), true);
    assert.equal(isReadOnlyCapability('workspace.snapshot.diff'), true);
    for (const mut of ['workspace.snapshot.create', 'workspace.snapshot.keep', 'workspace.snapshot.delete', 'workspace.snapshot.rollback']) {
      assert.equal(isReadOnlyCapability(mut), false, `${mut} must require a signed Broker grant`);
    }

    const verifier = new GrantVerifier('snapshot-grant-secret-32chars-min!', { expectedAgentId: 'snap-ag' });
    assert.equal(verifier.assertGrantForCapability('workspace.snapshot.list', {}, null).readOnly, true);
    assert.throws(
      () => verifier.assertGrantForCapability('workspace.snapshot.rollback', {}, null),
      (err) => err.status === 403 && err.code === 'GRANT_REQUIRED'
    );
  });

  await t.test('Snapshot capture excludes .env/keys, detects diffs, verifies SHA-256 tamper protection, and rolls back cleanly', async () => {
    const wsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-snap-ws-'));
    const snapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-snap-store-'));
    const projDir = path.join(wsRoot, 'app');

    try {
      fs.mkdirSync(path.join(projDir, 'src'), { recursive: true });
      fs.writeFileSync(path.join(projDir, 'README.md'), 'original-readme\n');
      fs.writeFileSync(path.join(projDir, 'src', 'index.js'), 'console.log("v1");\n');
      fs.writeFileSync(path.join(projDir, '.env'), 'API_SECRET=preserve_me\n');
      fs.writeFileSync(path.join(projDir, 'id_rsa'), 'PRIVATE KEY DO NOT CAPTURE\n');

      const opts = { allowedRoots: [wsRoot], snapshotRootDir: snapRoot };
      const snap = await createSnapshot({ rootPath: projDir, label: 'Before refactor' }, opts);
      assert.match(snap.snapshotId, /^snap_/);
      assert.equal(snap.fileCount, 2); // Only README.md & src/index.js
      assert.equal(snap.status, 'ACTIVE');

      const listed = await listSnapshots({ rootPath: projDir }, opts);
      assert.equal(listed.total, 1);

      // Mutate project files
      fs.writeFileSync(path.join(projDir, 'src', 'index.js'), 'console.log("broken-v2");\n');
      fs.unlinkSync(path.join(projDir, 'README.md'));
      fs.writeFileSync(path.join(projDir, 'new-temp.txt'), 'unwanted extra file\n');

      const diff = await diffSnapshot({ rootPath: projDir, snapshotId: snap.snapshotId }, opts);
      assert.deepEqual(diff.modified, ['src/index.js']);
      assert.deepEqual(diff.deleted, ['README.md']);
      assert.deepEqual(diff.added, ['new-temp.txt']);
      assert.equal(diff.totalChanges, 3);

      // Integrity tamper test on blob -> rollback must fail closed!
      const blobFile = path.join(snapRoot, snap.snapshotId, 'files', 'src', 'index.js');
      const originalBlob = fs.readFileSync(blobFile);
      fs.writeFileSync(blobFile, 'TAMPERED PAYLOAD');
      await assert.rejects(
        () => rollbackSnapshot({ rootPath: projDir, snapshotId: snap.snapshotId }, opts),
        (err) => err.status === 409 && err.code === 'SNAPSHOT_INTEGRITY_ERROR'
      );
      // Restore valid blob so rollback proceeds cleanly
      fs.writeFileSync(blobFile, originalBlob);

      const rb = await rollbackSnapshot({ rootPath: projDir, snapshotId: snap.snapshotId, removeAdded: true }, opts);
      assert.equal(rb.status, 'ROLLED_BACK');
      assert.equal(rb.restoredCount, 2);
      assert.equal(rb.removedAddedCount, 1);

      assert.equal(fs.readFileSync(path.join(projDir, 'src', 'index.js'), 'utf8'), 'console.log("v1");\n');
      assert.equal(fs.readFileSync(path.join(projDir, 'README.md'), 'utf8'), 'original-readme\n');
      assert.equal(fs.existsSync(path.join(projDir, 'new-temp.txt')), false);
      // Sensitive files untouched
      assert.equal(fs.readFileSync(path.join(projDir, '.env'), 'utf8'), 'API_SECRET=preserve_me\n');
      assert.equal(fs.readFileSync(path.join(projDir, 'id_rsa'), 'utf8'), 'PRIVATE KEY DO NOT CAPTURE\n');

      // Keep and Delete lifecycle
      const kept = await keepSnapshot({ rootPath: projDir, snapshotId: snap.snapshotId }, opts);
      assert.equal(kept.status, 'KEPT');

      const del = await deleteSnapshot({ rootPath: projDir, snapshotId: snap.snapshotId }, opts);
      assert.equal(del.deleted, true);
      assert.equal((await listSnapshots({ rootPath: projDir }, opts)).total, 0);
    } finally {
      fs.rmSync(wsRoot, { recursive: true, force: true });
      fs.rmSync(snapRoot, { recursive: true, force: true });
    }
  });

  await t.test('Enforces ALLOWED_WORKSPACE_ROOTS containment and blocks cross-root snapshot access', async () => {
    const rootA = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-snap-a-'));
    const rootB = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-snap-b-'));
    const snapRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-snap-s2-'));
    try {
      fs.writeFileSync(path.join(rootA, 'a.txt'), 'A');
      fs.writeFileSync(path.join(rootB, 'b.txt'), 'B');

      const snap = await createSnapshot({ rootPath: rootA }, { allowedRoots: [rootA, rootB], snapshotRootDir: snapRoot });
      await assert.rejects(
        () => rollbackSnapshot({ rootPath: rootB, snapshotId: snap.snapshotId }, { allowedRoots: [rootA, rootB], snapshotRootDir: snapRoot }),
        (err) => err.status === 403 && err.code === 'SNAPSHOT_ROOT_MISMATCH'
      );
      await assert.rejects(
        () => executeSnapshotCapability('workspace.snapshot.list', { rootPath: rootB }, { allowedRoots: [rootA], snapshotRootDir: snapRoot }),
        (err) => err.status === 403 && err.code === 'WORKSPACE_ROOT_NOT_ALLOWED'
      );
    } finally {
      fs.rmSync(rootA, { recursive: true, force: true });
      fs.rmSync(rootB, { recursive: true, force: true });
      fs.rmSync(snapRoot, { recursive: true, force: true });
    }
  });
});
