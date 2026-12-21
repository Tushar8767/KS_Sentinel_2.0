/**
 * KS Sentinel 2.0 — Gateway Policy Store
 * Phase 4 / P4-1: Policy Engine Persistence
 *
 * Stores operator-configured policy mode ('standard' | 'strict' | 'emergency')
 * atomically via jsonFileStore with corrupt-file backup recovery and rollback.
 *
 * Security invariants:
 * - Built-in invariants (AI != Authority, CRITICAL default deny, mutation gate)
 *   are immutable in PolicyEngine and cannot be weakened via persisted JSON.
 * - Lazy persistence on writes only so read-only startup/tests do not dirty disk.
 */

const path = require('path');
const { loadJsonStore, saveJsonAtomic } = require('../persistence/jsonFileStore');

const DEFAULT_POLICY_STORAGE_PATH = path.resolve(__dirname, '../../data/policies.json');
const VALID_POLICY_MODES = Object.freeze(['standard', 'strict', 'emergency']);

class PolicyStore {
  constructor(storagePath = DEFAULT_POLICY_STORAGE_PATH) {
    this.storagePath = storagePath;
    this.lastCorruptBackup = null;
    this.state = {
      version: '1.0.0',
      mode: 'standard',
      updatedAt: null,
      updatedBy: 'system',
      reason: 'Default Phase 4 policy baseline'
    };
    this.init();
  }

  init() {
    const { data, backedUpTo } = loadJsonStore(this.storagePath, 'POLICY STORE');
    this.lastCorruptBackup = backedUpTo;

    if (data && typeof data.mode === 'string' && VALID_POLICY_MODES.includes(data.mode)) {
      this.state = {
        version: '1.0.0',
        mode: data.mode,
        updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
        updatedBy: typeof data.updatedBy === 'string' ? data.updatedBy : 'system',
        reason: typeof data.reason === 'string' ? data.reason : ''
      };
    } else if (data) {
      console.warn('[POLICY STORE] Invalid policy mode in store; falling back to fail-safe "standard" mode.');
    }
  }

  getMode() {
    return this.state.mode;
  }

  getState() {
    return { ...this.state };
  }

  snapshot() {
    return structuredClone(this.state);
  }

  restore(snap) {
    this.state = snap;
  }

  withRollback(fn) {
    const snap = this.snapshot();
    try {
      return fn();
    } catch (err) {
      this.restore(snap);
      throw err;
    }
  }

  saveToDisk() {
    saveJsonAtomic(this.storagePath, this.state);
  }

  setMode(mode, { updatedBy = 'operator', reason = '' } = {}) {
    if (!VALID_POLICY_MODES.includes(mode)) {
      const err = new Error(`Invalid policy mode '${mode}'. Allowed values: ${VALID_POLICY_MODES.join(', ')}.`);
      err.status = 400;
      err.code = 'INVALID_POLICY_MODE';
      throw err;
    }

    return this.withRollback(() => {
      this.state = {
        version: '1.0.0',
        mode,
        updatedAt: new Date().toISOString(),
        updatedBy: String(updatedBy || 'operator'),
        reason: typeof reason === 'string' ? reason.trim() : ''
      };
      this.saveToDisk();
      return this.getState();
    });
  }
}

const policyStore = new PolicyStore();

module.exports = {
  PolicyStore,
  policyStore,
  DEFAULT_POLICY_STORAGE_PATH,
  VALID_POLICY_MODES
};
