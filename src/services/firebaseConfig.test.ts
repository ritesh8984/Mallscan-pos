import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getBuiltinFirebaseConfig,
  parseFirebaseConfigSnippet,
  validateFirebaseConfig,
} from './firebaseConfig';

test('getBuiltinFirebaseConfig loads provisioned firebase-applet-config.json including named firestoreDatabaseId', () => {
  const builtin = getBuiltinFirebaseConfig();
  assert.ok(builtin, 'Expected built-in firebase-applet-config.json to be valid');
  assert.equal(builtin.projectId, 'gen-lang-client-0942313140');
  assert.ok(
    builtin.firestoreDatabaseId &&
      builtin.firestoreDatabaseId.startsWith('ai-studio-mallscanpos-'),
    'Expected provisioned named firestoreDatabaseId to be loaded'
  );
});

test('parseFirebaseConfigSnippet extracts fields including firestoreDatabaseId from JS snippet without eval', () => {
  const jsSnippet = `
    // Import the functions you need from the SDKs you need
    const firebaseConfig = {
      apiKey: "AIzaSyExampleKey12345",
      authDomain: "sharma-mart.firebaseapp.com",
      projectId: "sharma-mart-pos",
      firestoreDatabaseId: "custom-db-id",
      storageBucket: "sharma-mart.firebasestorage.app",
      messagingSenderId: "1234567890",
      appId: "1:1234567890:web:abcdef123456",
    };
  `;

  const { parsed, matchedKeys } = parseFirebaseConfigSnippet(jsSnippet);
  assert.equal(parsed.apiKey, 'AIzaSyExampleKey12345');
  assert.equal(parsed.authDomain, 'sharma-mart.firebaseapp.com');
  assert.equal(parsed.projectId, 'sharma-mart-pos');
  assert.equal(parsed.firestoreDatabaseId, 'custom-db-id');
  assert.equal(parsed.appId, '1:1234567890:web:abcdef123456');
  assert.ok(matchedKeys.includes('apiKey'));
  assert.ok(matchedKeys.includes('firestoreDatabaseId'));

  const validation = validateFirebaseConfig(parsed);
  assert.equal(validation.valid, true);
});

test('parseFirebaseConfigSnippet parses strict JSON and single-quoted snippets cleanly', () => {
  const jsonInput = JSON.stringify({
    apiKey: 'AIzaTestJsonKey',
    authDomain: 'shop.firebaseapp.com',
    projectId: 'shop-123',
    appId: '1:99:web:abc',
  });
  const fromJson = parseFirebaseConfigSnippet(jsonInput);
  assert.equal(fromJson.parsed.projectId, 'shop-123');
  assert.equal(validateFirebaseConfig(fromJson.parsed).valid, true);

  const singleQuoted = `{ 'apiKey': 'Key1', 'authDomain': 'a.firebaseapp.com', 'projectId': 'p-1', 'appId': 'app-1' }`;
  const fromSingle = parseFirebaseConfigSnippet(singleQuoted);
  assert.equal(fromSingle.parsed.apiKey, 'Key1');
  assert.equal(validateFirebaseConfig(fromSingle.parsed).valid, true);
});

test('validateFirebaseConfig reports exact missing fields and rejects invalid projectId/authDomain', () => {
  const missing = validateFirebaseConfig({
    apiKey: 'AIzaOnlyKey',
    projectId: 'valid-project',
  });
  assert.equal(missing.valid, false);
  if (!missing.valid) {
    assert.deepEqual(missing.missingFields, ['authDomain', 'appId']);
    assert.match(missing.error, /authDomain/);
    assert.match(missing.error, /appId/);
  }

  const badProject = validateFirebaseConfig({
    apiKey: 'Key1',
    authDomain: 'myshop.firebaseapp.com',
    projectId: 'bad project!',
    appId: '1:2:web:3',
  });
  assert.equal(badProject.valid, false);

  const badDomain = validateFirebaseConfig({
    apiKey: 'Key1',
    authDomain: 'not-a-domain',
    projectId: 'good-project',
    appId: '1:2:web:3',
  });
  assert.equal(badDomain.valid, false);
});
