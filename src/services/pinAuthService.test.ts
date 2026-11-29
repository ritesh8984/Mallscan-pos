import test from 'node:test';
import assert from 'node:assert/strict';
import { hashPin, isValidPin, isValidPinHash, verifyPin } from './pinAuthService';

test('isValidPin accepts strictly 4 numeric digits', () => {
  assert.equal(isValidPin('1234'), true);
  assert.equal(isValidPin('0000'), true);
  assert.equal(isValidPin('123'), false);
  assert.equal(isValidPin('12345'), false);
  assert.equal(isValidPin('12a4'), false);
  assert.equal(isValidPin(''), false);
});

test('hashPin produces a deterministic 64-char SHA-256 hex digest distinct from plaintext', async () => {
  const hash1 = await hashPin('1234');
  const hash2 = await hashPin('1234');
  const hashOther = await hashPin('5678');

  assert.equal(hash1.length, 64);
  assert.equal(isValidPinHash(hash1), true);
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hashOther);
  assert.equal(hash1.includes('1234'), false);

  await assert.rejects(() => hashPin('12'), /4 numeric digits/);
});

test('verifyPin returns true only for matching 4-digit PIN and valid SHA-256 hash', async () => {
  const stored = await hashPin('4829');

  assert.equal(await verifyPin('4829', stored), true);
  assert.equal(await verifyPin('4829', stored.toUpperCase()), true);
  assert.equal(await verifyPin('4828', stored), false);
  assert.equal(await verifyPin('482', stored), false);
  assert.equal(await verifyPin('4829', ''), false);
  assert.equal(await verifyPin('4829', 'not-a-valid-hash'), false);
});
