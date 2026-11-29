/* MallScan POS — Safe Offline Service Worker (Phase 6D) */
const CACHE_NAME = 'mallscan-pos-shell-v1';

const PRECACHE_URLS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

const STATIC_EXT_PATTERN = /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff|woff2|wasm)$/i;

function shouldBypassRequest(request) {
  if (!request || request.method !== 'GET') {
    return true;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return true;
  }

  // Only handle http/https requests on the same origin
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }
  if (url.origin !== self.location.origin) {
    // Automatically bypasses external APIs (openfoodfacts.org, firestore.googleapis.com, etc.)
    return true;
  }

  const pathname = url.pathname;

  // Never intercept or cache backend API routes
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return true;
  }

  // Never intercept Vite dev server / HMR internals or service worker self-requests
  if (
    pathname === '/sw.js' ||
    pathname.startsWith('/@vite') ||
    pathname.startsWith('/@fs') ||
    pathname.startsWith('/@react-refresh') ||
    pathname.startsWith('/node_modules/.vite') ||
    pathname === '/__vite_ping'
  ) {
    return true;
  }

  return false;
}

function isCacheableAsset(request) {
  if (request.mode === 'navigate') {
    return true;
  }
  try {
    const url = new URL(request.url);
    if (url.pathname === '/' || url.pathname === '/index.html' || url.pathname === '/manifest.json') {
      return true;
    }
    return STATIC_EXT_PATTERN.test(url.pathname);
  } catch {
    return false;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        Promise.allSettled(
          PRECACHE_URLS.map((assetUrl) =>
            fetch(assetUrl, { cache: 'reload' })
              .then((res) => {
                if (res && res.ok && res.status === 200) {
                  return cache.put(assetUrl, res);
                }
                return undefined;
              })
              .catch(() => undefined)
          )
        )
      )
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (shouldBypassRequest(request) || !isCacheableAsset(request)) {
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (
          networkResponse &&
          networkResponse.ok &&
          networkResponse.status === 200 &&
          networkResponse.type === 'basic'
        ) {
          const responseClone = networkResponse.clone();
          caches
            .open(CACHE_NAME)
            .then((cache) => {
              const tasks = [cache.put(request, responseClone)];
              if (request.mode === 'navigate') {
                tasks.push(cache.put('/', networkResponse.clone()));
              }
              return Promise.all(tasks);
            })
            .catch(() => undefined);
        }
        return networkResponse;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const directMatch = await cache.match(request);
        if (directMatch) {
          return directMatch;
        }
        if (request.mode === 'navigate') {
          const shellFallback = (await cache.match('/')) || (await cache.match('/index.html'));
          if (shellFallback) {
            return shellFallback;
          }
        }
        return new Response('Offline — cached asset unavailable.', {
          status: 503,
          statusText: 'Service Unavailable',
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
  );
});
