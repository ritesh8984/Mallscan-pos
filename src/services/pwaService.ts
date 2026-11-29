export const PWA_CACHE_NAME = 'mallscan-pos-shell-v1';

const STATIC_EXT_PATTERN = /\.(?:js|mjs|css|png|jpg|jpeg|webp|svg|ico|woff|woff2|wasm)$/i;

export type ServiceWorkerRegistrationState =
  | 'registered'
  | 'unsupported'
  | 'skipped'
  | 'error';

export interface PwaRegistrationResult {
  state: ServiceWorkerRegistrationState;
  scope?: string;
}

export interface PwaRuntimeStatus {
  supported: boolean;
  swActive: boolean;
  cacheReady: boolean;
  cachedEntriesCount: number;
}

/**
 * Pure mirror of public/sw.js bypass rules so unit tests can enforce safety invariants:
 * NEVER intercept /api/*, non-GET requests, Vite HMR/dev internals, or cross-origin APIs.
 */
export function shouldBypassServiceWorker(
  urlString: string,
  method: string,
  currentOrigin: string
): boolean {
  if (method.toUpperCase() !== 'GET') {
    return true;
  }

  let url: URL;
  try {
    url = new URL(urlString, currentOrigin);
  } catch {
    return true;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return true;
  }

  if (url.origin !== currentOrigin) {
    return true;
  }

  const pathname = url.pathname;
  if (pathname === '/api' || pathname.startsWith('/api/')) {
    return true;
  }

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

export function isCacheableStaticAssetPath(pathname: string, isNavigate = false): boolean {
  if (isNavigate) {
    return true;
  }
  if (pathname === '/' || pathname === '/index.html' || pathname === '/manifest.json') {
    return true;
  }
  return STATIC_EXT_PATTERN.test(pathname);
}

export function detectStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const matchStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const navWithStandalone = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(matchStandalone || navWithStandalone.standalone === true);
}

export function detectIosSafari(userAgent?: string): boolean {
  const ua = (
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '')
  ).toLowerCase();
  if (!ua) return false;
  const isIosDevice = /iphone|ipad|ipod/.test(ua);
  const isSafari = /safari/.test(ua) && !/crios|fxios|edgios|opios/.test(ua);
  return isIosDevice && isSafari;
}

/**
 * Registers /sw.js safely inside try/catch without ever throwing unhandled errors
 * or logging noisy errors inside restricted preview frames.
 */
export async function registerPwaServiceWorker(): Promise<PwaRegistrationResult> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { state: 'unsupported' };
  }

  if (!('serviceWorker' in navigator)) {
    return { state: 'unsupported' };
  }

  // Service workers require HTTPS or localhost/127.0.0.1
  const isSecure =
    window.isSecureContext ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';
  if (!isSecure) {
    return { state: 'skipped' };
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
    });
    return {
      state: 'registered',
      scope: registration.scope,
    };
  } catch {
    // Gracefully skip if running inside a sandboxed preview frame that blocks SW
    return { state: 'skipped' };
  }
}

export async function inspectPwaCacheStatus(): Promise<PwaRuntimeStatus> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return { supported: false, swActive: false, cacheReady: false, cachedEntriesCount: 0 };
  }

  const supported = 'serviceWorker' in navigator;
  let swActive = false;
  let cacheReady = false;
  let cachedEntriesCount = 0;

  if (supported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      swActive = Boolean(reg && (reg.active || reg.installing || reg.waiting));
    } catch {
      swActive = false;
    }
  }

  if ('caches' in window) {
    try {
      const hasCache = await window.caches.has(PWA_CACHE_NAME);
      if (hasCache) {
        const cache = await window.caches.open(PWA_CACHE_NAME);
        const keys = await cache.keys();
        cachedEntriesCount = keys.length;
        cacheReady = cachedEntriesCount > 0;
      }
    } catch {
      cacheReady = false;
    }
  }

  return {
    supported,
    swActive,
    cacheReady,
    cachedEntriesCount,
  };
}
