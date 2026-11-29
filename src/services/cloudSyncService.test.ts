import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chunkOperations,
  formatFirebaseError,
  mergeRemoteRecordsByKey,
  sanitizeFirestoreDocId,
  stripUndefinedDeep,
} from './cloudSyncService';

test('sanitizeFirestoreDocId blocks slashes, parent traversal, and blank IDs', () => {
  assert.equal(sanitizeFirestoreDocId('8901719110016'), '8901719110016');
  assert.equal(sanitizeFirestoreDocId('../shops/other'), '__shops_other');
  assert.equal(sanitizeFirestoreDocId('INV/2026/0001'), 'INV_2026_0001');
  assert.equal(sanitizeFirestoreDocId('   '), 'unknown_doc');
  assert.equal(sanitizeFirestoreDocId('a'.repeat(200)).length, 128);
});

test('stripUndefinedDeep removes undefined object keys and array entries recursively', () => {
  const input = {
    invoiceId: 'INV-2026-0001',
    customerName: undefined,
    nested: {
      note: 'Paid cash',
      extra: undefined,
    },
    items: [{ name: 'Salt', note: undefined }, undefined],
  };

  const cleaned = stripUndefinedDeep(input) as Record<string, unknown>;
  assert.equal('customerName' in cleaned, false);
  assert.deepEqual(cleaned.nested, { note: 'Paid cash' });
  assert.deepEqual(cleaned.items, [{ name: 'Salt' }]);
});

test('chunkOperations splits large uploads into batches of <= 400 docs', () => {
  const ops = Array.from({ length: 850 }, (_, idx) => idx);
  const chunks = chunkOperations(ops, 400);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, 400);
  assert.equal(chunks[1].length, 400);
  assert.equal(chunks[2].length, 50);
});

test('mergeRemoteRecordsByKey preserves older local records while updating newer remote records', () => {
  const local = [
    { id: 'INV-1', ts: 100, status: 'pending' },
    { id: 'INV-2', ts: 200, status: 'pending' },
  ];
  const remote = [
    { id: 'INV-2', ts: 200, status: 'sent' },
    { id: 'INV-3', ts: 300, status: 'sent' },
  ];
  const merged = mergeRemoteRecordsByKey(
    local,
    remote,
    (r) => r.id,
    (a, b) => b.ts - a.ts
  );
  assert.deepEqual(merged, [
    { id: 'INV-3', ts: 300, status: 'sent' },
    { id: 'INV-2', ts: 200, status: 'sent' },
    { id: 'INV-1', ts: 100, status: 'pending' },
  ]);
});

test('formatFirebaseError returns actionable shopkeeper copy for Auth and Firestore codes', () => {
  assert.match(
    formatFirebaseError({ code: 'permission-denied' }),
    /Firestore Security Rules/i
  );
  assert.match(
    formatFirebaseError({ code: 'auth/invalid-credential' }),
    /Incorrect email or password/i
  );
  assert.match(
    formatFirebaseError({ code: 'auth/operation-not-allowed' }),
    /Sign-in method/i
  );
  assert.match(
    formatFirebaseError({ code: 'resource-exhausted' }),
    /Spark daily free quota/i
  );
});
