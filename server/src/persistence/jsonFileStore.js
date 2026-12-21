/**
 * KS Sentinel 2.0 — Atomic JSON Store & Corrupt-File Recovery Helpers
 * Phase 2 / P2-2: Store Integrity & Persistence Rollback
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Loads a JSON store file safely.
 * If the file is corrupted or malformed, preserves a `.corrupt.<ts>.bak` copy
 * before returning `{ data: null, backedUpTo }` so callers never silently destroy data.
 */
function loadJsonStore(storagePath, storeLabel = 'STORE') {
  if (!storagePath || !fs.existsSync(storagePath)) {
    return { data: null, backedUpTo: null };
  }

  try {
    const raw = fs.readFileSync(storagePath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Root JSON value must be an object.');
    }
    return { data: parsed, backedUpTo: null };
  } catch (err) {
    const backupPath = `${storagePath}.corrupt.${Date.now()}.${crypto.randomBytes(2).toString('hex')}.bak`;
    let backedUpTo = null;
    try {
      fs.copyFileSync(storagePath, backupPath);
      backedUpTo = backupPath;
      console.warn(`[${storeLabel}] Corrupt JSON detected; backup saved to ${path.basename(backupPath)} (${err.message})`);
    } catch (backupErr) {
      console.warn(`[${storeLabel}] Failed to back up corrupt store (${backupErr.message}); original error: ${err.message}`);
    }
    return { data: null, backedUpTo };
  }
}

/**
 * Atomically writes JSON payload to `storagePath` via temporary file + rename.
 * Propagates persistence errors (`status = 500`, `code = 'STORAGE_WRITE_FAILED'`) instead of swallowing them.
 */
function saveJsonAtomic(storagePath, payload) {
  let tmpPath = null;
  try {
    const dir = path.dirname(storagePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }

    tmpPath = `${storagePath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8');
    try {
      fs.renameSync(tmpPath, storagePath);
      tmpPath = null;
    } catch {
      fs.copyFileSync(tmpPath, storagePath);
      fs.unlinkSync(tmpPath);
      tmpPath = null;
    }
  } catch (err) {
    if (tmpPath) {
      try {
        fs.unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
    }
    const persistErr = new Error(`Failed to persist store to disk: ${err && err.message ? err.message : 'Write error'}`);
    persistErr.status = 500;
    persistErr.code = 'STORAGE_WRITE_FAILED';
    persistErr.cause = err;
    throw persistErr;
  }
}

module.exports = {
  loadJsonStore,
  saveJsonAtomic
};
