const test = require('node:test');
const assert = require('node:assert/strict');
const { due, expireOne } = require('./image-retention.cjs');
const start = new Date('2026-12-01T00:00:00Z');
const now = start.getTime() + 90 * 86400000;
const policy = { days: 90, effectiveFrom: start };
test('retention is opt-in and applies only to eligible new files from upload time', () => {
  assert.equal(due({ createdAt: start }, policy, now), true);
  assert.equal(due({ createdAt: start }, policy, now - 1), false);
  for (const f of [{}, { createdAt: new Date(start - 1) }, { createdAt: start, expiredAt: start }, { createdAt: start, expiresAt: start }]) assert.equal(due(f, policy, now), false);
  assert.equal(due({ createdAt: start }, { ...policy, days: null }, now), false);
});
test('cloud failures, missing restore evidence and stale copies never authorize deletion', async () => {
  const old = new Date(100000);
  const file = { _id: 'one', createdAt: old, storageKey: 'images/u/key' };
  for (const scenario of ['unverified', 'no archive', 'download failed', 'metadata changed', 'R2 changed', 'shared key', 'permanent']) {
    const db = { collection(name) { return { findOne: async query => {
      if (name === 'files') return scenario === 'shared key' ? {} : null;
      if (name === 'xwork_image_backups') return scenario === 'no archive' ? null : { sha256: 'hash', revision: 'rev', etag: 'v1', verifiedAt: old };
      if (name === 'xwork_image_expirations') return null;
      return query._id === 'verification' ? (scenario === 'unverified' ? null : {}) : { effectiveFrom: old, days: scenario === 'permanent' ? null : 30 };
    } }; } };
    await expireOne({ db, file, verifyCloud: async () => scenario !== 'download failed', fingerprint: async () => scenario === 'metadata changed' ? 'new' : 'rev',
      objectExists: async () => scenario === 'R2 changed' ? 'v2' : 'v1', deleteVersion: () => assert.fail(scenario) });
  }
});
