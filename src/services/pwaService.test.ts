import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectIosSafari,
  isCacheableStaticAssetPath,
  shouldBypassServiceWorker,
} from './pwaService';

const ORIGIN = 'https://mallscan.example.com';

test('shouldBypassServiceWorker strictly skips /api/*, non-GET, Vite HMR, and external APIs', () => {
  // Backend API routes must never be intercepted
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/api/health`, 'GET', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/api/receipts/INV-1/abc.pdf`, 'GET', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/api/extract-product`, 'POST', ORIGIN), true);

  // Non-GET requests must never be intercepted
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/`, 'POST', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/assets/app.js`, 'PUT', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/assets/app.js`, 'DELETE', ORIGIN), true);

  // Vite dev / HMR internals & sw.js itself
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/@vite/client`, 'GET', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/@fs/app/src/main.tsx`, 'GET', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/node_modules/.vite/deps/react.js`, 'GET', ORIGIN), true);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/sw.js`, 'GET', ORIGIN), true);

  // External APIs (OpenFoodFacts, Firestore, WhatsApp)
  assert.equal(
    shouldBypassServiceWorker('https://world.openfoodfacts.org/api/v2/product/8901.json', 'GET', ORIGIN),
    true
  );
  assert.equal(
    shouldBypassServiceWorker('https://firestore.googleapis.com/v1/projects/demo', 'GET', ORIGIN),
    true
  );

  // Same-origin app shell & static/WASM assets SHOULD NOT be bypassed
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/`, 'GET', ORIGIN), false);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/assets/index-abc123.js`, 'GET', ORIGIN), false);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/assets/zxing_reader.wasm`, 'GET', ORIGIN), false);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/icons/icon-192.png`, 'GET', ORIGIN), false);
  assert.equal(shouldBypassServiceWorker(`${ORIGIN}/manifest.json`, 'GET', ORIGIN), false);
});

test('isCacheableStaticAssetPath allows navigations and static/WASM bundles only', () => {
  assert.equal(isCacheableStaticAssetPath('/', true), true);
  assert.equal(isCacheableStaticAssetPath('/pos', true), true);
  assert.equal(isCacheableStaticAssetPath('/manifest.json', false), true);
  assert.equal(isCacheableStaticAssetPath('/assets/app.js', false), true);
  assert.equal(isCacheableStaticAssetPath('/assets/style.css', false), true);
  assert.equal(isCacheableStaticAssetPath('/assets/scanner.wasm', false), true);
  assert.equal(isCacheableStaticAssetPath('/icons/icon-512.png', false), true);
  assert.equal(isCacheableStaticAssetPath('/fonts/jakarta.woff2', false), true);
  assert.equal(isCacheableStaticAssetPath('/unknown-endpoint', false), false);
});

test('detectIosSafari identifies iOS Safari and excludes Chrome on iOS and Android Chrome', () => {
  const iosSafariUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
  const iosChromeUa =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.0.0 Mobile/15E148 Safari/604.1';
  const androidChromeUa =
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36';

  assert.equal(detectIosSafari(iosSafariUa), true);
  assert.equal(detectIosSafari(iosChromeUa), false);
  assert.equal(detectIosSafari(androidChromeUa), false);
});
