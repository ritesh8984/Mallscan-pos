import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { getAuth, type Auth } from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import appletConfigJson from '../../firebase-applet-config.json';

export const FIREBASE_CONFIG_STORAGE_KEY = 'mallscan_pos_v1_firebase_config';

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

export type FirebaseConfigSource = 'builtin' | 'local_storage' | 'none';

export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  config: FirebaseWebConfig;
  source: Exclude<FirebaseConfigSource, 'none'>;
}

export interface FirebaseConfigValidationSuccess {
  valid: true;
  config: FirebaseWebConfig;
}

export interface FirebaseConfigValidationError {
  valid: false;
  missingFields: string[];
  error: string;
}

export type FirebaseConfigValidationResult =
  | FirebaseConfigValidationSuccess
  | FirebaseConfigValidationError;

const REQUIRED_KEYS: ReadonlyArray<keyof Pick<FirebaseWebConfig, 'apiKey' | 'authDomain' | 'projectId' | 'appId'>> = [
  'apiKey',
  'authDomain',
  'projectId',
  'appId',
];

const OPTIONAL_KEYS: ReadonlyArray<
  keyof Pick<FirebaseWebConfig, 'firestoreDatabaseId' | 'storageBucket' | 'messagingSenderId'>
> = ['firestoreDatabaseId', 'storageBucket', 'messagingSenderId'];

function cleanField(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isSafeConfigString(value: string, maxLen = 256): boolean {
  return value.length > 0 && value.length <= maxLen && !/[\r\n<>]/.test(value);
}

/**
 * Validates the 4 required Firebase Web App config identifiers plus optional firestoreDatabaseId.
 */
export function validateFirebaseConfig(
  raw: Partial<FirebaseWebConfig> | null | undefined
): FirebaseConfigValidationResult {
  if (!raw || typeof raw !== 'object') {
    return {
      valid: false,
      missingFields: [...REQUIRED_KEYS],
      error: 'Please enter apiKey, authDomain, projectId, and appId.',
    };
  }

  const apiKey = cleanField(raw.apiKey);
  const authDomain = cleanField(raw.authDomain);
  const projectId = cleanField(raw.projectId);
  const appId = cleanField(raw.appId);
  const firestoreDatabaseId = cleanField(raw.firestoreDatabaseId);
  const storageBucket = cleanField(raw.storageBucket);
  const messagingSenderId = cleanField(raw.messagingSenderId);

  const missingFields: string[] = [];
  if (!isSafeConfigString(apiKey)) missingFields.push('apiKey');
  if (!isSafeConfigString(authDomain)) missingFields.push('authDomain');
  if (!isSafeConfigString(projectId)) missingFields.push('projectId');
  if (!isSafeConfigString(appId)) missingFields.push('appId');

  if (missingFields.length > 0) {
    return {
      valid: false,
      missingFields,
      error: `Missing required Firebase field${missingFields.length > 1 ? 's' : ''}: ${missingFields.join(', ')}.`,
    };
  }

  if (!/^[a-z0-9-]+$/i.test(projectId) || projectId === 'remixed-project-id') {
    return {
      valid: false,
      missingFields: ['projectId'],
      error: 'projectId should contain only letters, numbers, and hyphens.',
    };
  }

  if (!authDomain.includes('.')) {
    return {
      valid: false,
      missingFields: ['authDomain'],
      error: 'authDomain must be a valid domain (e.g. my-shop.firebaseapp.com).',
    };
  }

  const config: FirebaseWebConfig = {
    apiKey,
    authDomain,
    projectId,
    appId,
    ...(isSafeConfigString(firestoreDatabaseId) ? { firestoreDatabaseId } : {}),
    ...(isSafeConfigString(storageBucket) ? { storageBucket } : {}),
    ...(isSafeConfigString(messagingSenderId) ? { messagingSenderId } : {}),
  };

  return { valid: true, config };
}

/**
 * Safely parses either raw JSON or a Firebase Console JS snippet
 * (`const firebaseConfig = { apiKey: "...", ... };`) without ever using eval().
 */
export function parseFirebaseConfigSnippet(
  rawInput: string
): { parsed: Partial<FirebaseWebConfig>; matchedKeys: string[] } {
  const input = rawInput.trim();
  if (!input) {
    return { parsed: {}, matchedKeys: [] };
  }

  // Fast path: strict JSON object
  try {
    const jsonCandidate = JSON.parse(input) as unknown;
    if (jsonCandidate && typeof jsonCandidate === 'object' && !Array.isArray(jsonCandidate)) {
      const record = jsonCandidate as Record<string, unknown>;
      const parsed: Partial<FirebaseWebConfig> = {};
      const matchedKeys: string[] = [];
      for (const key of [...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
        const val = cleanField(record[key]);
        if (val) {
          parsed[key] = val;
          matchedKeys.push(key);
        }
      }
      if (matchedKeys.length > 0) {
        return { parsed, matchedKeys };
      }
    }
  } catch {
    // Fall through to safe key-value snippet parser
  }

  // Strip JS line/block comments before scanning key: "value" pairs
  const stripped = input
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|\s)\/\/.*$/gm, ' ');

  const parsed: Partial<FirebaseWebConfig> = {};
  const matchedKeys: string[] = [];

  for (const key of [...REQUIRED_KEYS, ...OPTIONAL_KEYS]) {
    const regex = new RegExp(
      `(?:["']?${key}["']?)\\s*:\\s*(?:"([^"\\r\\n]+)"|'([^'\\r\\n]+)')`,
      'i'
    );
    const match = regex.exec(stripped);
    const value = cleanField(match?.[1] ?? match?.[2] ?? '');
    if (value) {
      parsed[key] = value;
      matchedKeys.push(key);
    }
  }

  return { parsed, matchedKeys };
}

function readBrowserStorage(key: string): string | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted environments
  }
  return null;
}

function writeBrowserStorage(key: string, value: string): void {
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(key, value);
  }
}

function removeBrowserStorage(key: string): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage removal errors
  }
}

/**
 * Loads the built-in AI Studio Firebase integration configuration from `firebase-applet-config.json`.
 */
export function getBuiltinFirebaseConfig(): FirebaseWebConfig | null {
  try {
    const raw = appletConfigJson as Partial<FirebaseWebConfig> | null | undefined;
    const result = validateFirebaseConfig(raw);
    return result.valid ? result.config : null;
  } catch {
    return null;
  }
}

export function getSavedFirebaseConfig(): FirebaseWebConfig | null {
  const raw = readBrowserStorage(FIREBASE_CONFIG_STORAGE_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseWebConfig>;
    const result = validateFirebaseConfig(parsed);
    return result.valid ? result.config : null;
  } catch {
    return null;
  }
}

export function getActiveFirebaseConfig(): {
  config: FirebaseWebConfig | null;
  source: FirebaseConfigSource;
} {
  const localCfg = getSavedFirebaseConfig();
  if (localCfg) {
    return { config: localCfg, source: 'local_storage' };
  }
  const builtinCfg = getBuiltinFirebaseConfig();
  if (builtinCfg) {
    return { config: builtinCfg, source: 'builtin' };
  }
  return { config: null, source: 'none' };
}

export function isFirebaseConfigured(): boolean {
  return getActiveFirebaseConfig().config !== null;
}

let cachedServices: FirebaseServices | null = null;
let cachedConfigKey = '';
let appInstanceCounter = 0;
let hasValidatedConnection = false;

function computeConfigFingerprint(cfg: FirebaseWebConfig): string {
  return `${cfg.projectId}|${cfg.appId}|${cfg.authDomain}|${cfg.apiKey}|${cfg.firestoreDatabaseId ?? ''}`;
}

async function testFirestoreConnection(db: Firestore): Promise<void> {
  if (hasValidatedConnection) return;
  hasValidatedConnection = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

export function initFirebaseIfConfigured(): FirebaseServices | null {
  const { config, source } = getActiveFirebaseConfig();
  if (!config || source === 'none') {
    return null;
  }

  const fingerprint = computeConfigFingerprint(config);
  if (cachedServices && cachedConfigKey === fingerprint) {
    return cachedServices;
  }

  try {
    appInstanceCounter += 1;
    const appName = `mallscan-pos-${appInstanceCounter}`;
    const app = initializeApp(config, appName);
    const auth = getAuth(app);
    const databaseId = config.firestoreDatabaseId?.trim() || undefined;

    let db: Firestore;
    try {
      db = databaseId
        ? initializeFirestore(
            app,
            {
              localCache: persistentLocalCache({
                tabManager: persistentMultipleTabManager(),
              }),
            },
            databaseId
          )
        : initializeFirestore(app, {
            localCache: persistentLocalCache({
              tabManager: persistentMultipleTabManager(),
            }),
          });
    } catch {
      db = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
    }

    cachedServices = { app, auth, db, config, source };
    cachedConfigKey = fingerprint;
    void testFirestoreConnection(db);
    return cachedServices;
  } catch {
    return null;
  }
}

export function getFirebaseServices(): FirebaseServices | null {
  return initFirebaseIfConfigured();
}

export async function saveFirebaseConfig(
  cfg: FirebaseWebConfig
): Promise<FirebaseServices> {
  const validation = validateFirebaseConfig(cfg);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  // Clean up any previous Firebase App instance before connecting to new config
  if (cachedServices) {
    const prevApp = cachedServices.app;
    cachedServices = null;
    cachedConfigKey = '';
    try {
      await deleteApp(prevApp);
    } catch {
      // Safe to ignore cleanup errors
    }
  }

  writeBrowserStorage(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(validation.config));

  const services = initFirebaseIfConfigured();
  if (!services) {
    throw new Error('Could not initialize Firebase with the provided configuration.');
  }
  return services;
}

export async function clearFirebaseConfig(): Promise<void> {
  removeBrowserStorage(FIREBASE_CONFIG_STORAGE_KEY);
  if (cachedServices) {
    const prevApp = cachedServices.app;
    cachedServices = null;
    cachedConfigKey = '';
    try {
      await deleteApp(prevApp);
    } catch {
      // Safe to ignore cleanup errors
    }
  }
}
