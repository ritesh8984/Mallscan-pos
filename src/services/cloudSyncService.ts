import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  setDoc,
  writeBatch,
  type Firestore,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFirebaseServices } from './firebaseConfig';
import {
  localStorageRepo,
  type CloudMutationEvent,
} from './storageRepo';

export const SYNC_UPDATED_EVENT = 'mallscan:sync-updated';
export const RECENT_SYNC_LIMIT = 250;
export const MAX_WRITE_BATCH_OPS = 400;

export type CloudSyncStatus =
  | 'local_only'
  | 'connecting'
  | 'synced'
  | 'syncing'
  | 'offline_queued'
  | 'error';

export type SyncedCollectionName =
  | 'settings'
  | 'products'
  | 'customers'
  | 'invoices'
  | 'heldBills'
  | 'khata'
  | 'all';

export interface CloudSyncCallbacks {
  onStatusChange?: (status: CloudSyncStatus) => void;
  onSynced?: (isoTimestamp: string, collectionName: SyncedCollectionName) => void;
  onError?: (message: string) => void;
}

export interface PushCloudSummary {
  uploadedDocs: number;
  batchesCommitted: number;
}

export interface PullCloudSummary {
  settingsLoaded: boolean;
  productsCount: number;
  customersCount: number;
  invoicesCount: number;
  heldBillsCount: number;
  khataCount: number;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function buildFirestoreErrorInfo(
  error: unknown,
  operationType: OperationType,
  path: string | null
): FirestoreErrorInfo {
  const currentUser = getFirebaseServices()?.auth.currentUser;
  return {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: currentUser?.email ?? null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo = buildFirestoreErrorInfo(error, operationType, path);
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

/**
 * Sanitizes a key into a safe Firestore single-segment document ID
 * (prevents slash path traversal, dot segments, or oversized IDs).
 */
export function sanitizeFirestoreDocId(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/\//g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/\s+/g, '_');

  if (!cleaned || cleaned === '.') {
    return 'unknown_doc';
  }
  return cleaned.slice(0, 128);
}

/**
 * Recursively strips keys with `undefined` values because Firestore rejects
 * explicit `undefined` fields during `setDoc` / `writeBatch.set`.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Splits write operations safely into chunks of <= 400 docs
 * (well beneath Firestore's 500 writes per batch hard limit).
 */
export function chunkOperations<T>(
  items: readonly T[],
  maxChunkSize = MAX_WRITE_BATCH_OPS
): T[][] {
  const safeSize = Math.max(1, Math.min(450, Math.floor(maxChunkSize)));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Pure helper to merge recent remote records with local records by key
 * so a 250-doc remote listener never wipes older local history.
 */
export function mergeRemoteRecordsByKey<T>(
  local: readonly T[],
  remote: readonly T[],
  getKey: (item: T) => string,
  sortFn?: (a: T, b: T) => number
): T[] {
  const map = new Map<string, T>();
  for (const item of local) {
    map.set(getKey(item), item);
  }
  for (const item of remote) {
    map.set(getKey(item), item);
  }
  const merged = Array.from(map.values());
  if (sortFn) {
    merged.sort(sortFn);
  }
  return merged;
}

/**
 * Converts Firebase Auth / Firestore error codes into clear shopkeeper-friendly copy.
 */
export function formatFirebaseError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/operation-not-allowed':
      return 'Enable Email/Password or Google Sign-In in Firebase Console → Authentication → Sign-in method.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Allow popups for this site and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In was cancelled before completion.';
    case 'auth/unauthorized-domain':
      return 'Add this website domain under Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network unavailable. Check your internet connection to sign in.';
    case 'auth/invalid-api-key':
      return 'Invalid Firebase apiKey. Please verify the Firebase Web Config copied from Firebase Console.';
    case 'permission-denied':
      return 'Firestore permission denied. Paste the Firestore Security Rules shown below into Firebase Console → Firestore → Rules.';
    case 'resource-exhausted':
      return 'Firebase Spark daily free quota reached. Local POS billing continues offline and cloud sync resumes tomorrow.';
    case 'unavailable':
      return 'Cloud Firestore is temporarily unreachable. Changes are safely queued offline.';
    default: {
      if (error instanceof Error && error.message.trim().length > 0) {
        return error.message;
      }
      return 'Cloud sync encountered an unexpected error. Local POS data remains safe.';
    }
  }
}

export function dispatchSyncUpdatedEvent(collectionName: SyncedCollectionName): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(
      new CustomEvent<{ collection: SyncedCollectionName }>(SYNC_UPDATED_EVENT, {
        detail: { collection: collectionName },
      })
    );
  } catch {
    // Ignore event dispatch failures in non-DOM contexts
  }
}

function getDbOrThrow(): Firestore {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error('Firebase is not configured yet.');
  }
  return services.db;
}

interface BatchWriteOp {
  ref: ReturnType<typeof doc>;
  data: Record<string, unknown>;
}

async function commitChunkedSetOps(
  db: Firestore,
  ops: readonly BatchWriteOp[]
): Promise<{ uploadedDocs: number; batchesCommitted: number }> {
  const chunks = chunkOperations(ops, MAX_WRITE_BATCH_OPS);
  let batchesCommitted = 0;

  for (const chunk of chunks) {
    const batch = writeBatch(db);
    for (const op of chunk) {
      batch.set(op.ref, op.data, { merge: true });
    }
    await batch.commit();
    batchesCommitted += 1;
  }

  return {
    uploadedDocs: ops.length,
    batchesCommitted,
  };
}

/**
 * Mirrors a single local StorageRepository mutation to Firestore in the background.
 * Firestore's persistentLocalCache automatically queues offline mutations and syncs on reconnect.
 */
async function mirrorOutboundMutation(
  db: Firestore,
  uid: string,
  event: CloudMutationEvent,
  callbacks: CloudSyncCallbacks
): Promise<void> {
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  callbacks.onStatusChange?.(isOffline ? 'offline_queued' : 'syncing');

  try {
    switch (event.type) {
      case 'upsert_settings': {
        await setDoc(
          doc(db, 'shops', uid, 'meta', 'settings'),
          stripUndefinedDeep(event.settings),
          { merge: true }
        );
        break;
      }
      case 'upsert_product': {
        const docId = sanitizeFirestoreDocId(event.product.barcode);
        await setDoc(
          doc(db, 'shops', uid, 'products', docId),
          stripUndefinedDeep(event.product),
          { merge: true }
        );
        break;
      }
      case 'delete_product': {
        const docId = sanitizeFirestoreDocId(event.barcode);
        await deleteDoc(doc(db, 'shops', uid, 'products', docId));
        break;
      }
      case 'replace_products': {
        const ops: BatchWriteOp[] = event.products.map((product) => ({
          ref: doc(db, 'shops', uid, 'products', sanitizeFirestoreDocId(product.barcode)),
          data: stripUndefinedDeep(product) as unknown as Record<string, unknown>,
        }));
        await commitChunkedSetOps(db, ops);
        break;
      }
      case 'upsert_customer': {
        const docId = sanitizeFirestoreDocId(event.customer.mobile);
        await setDoc(
          doc(db, 'shops', uid, 'customers', docId),
          stripUndefinedDeep(event.customer),
          { merge: true }
        );
        break;
      }
      case 'upsert_invoice': {
        const docId = sanitizeFirestoreDocId(event.invoice.invoiceId);
        await setDoc(
          doc(db, 'shops', uid, 'invoices', docId),
          stripUndefinedDeep(event.invoice),
          { merge: true }
        );
        break;
      }
      case 'upsert_held_bill': {
        const docId = sanitizeFirestoreDocId(event.bill.id);
        await setDoc(
          doc(db, 'shops', uid, 'heldBills', docId),
          stripUndefinedDeep(event.bill),
          { merge: true }
        );
        break;
      }
      case 'delete_held_bill': {
        const docId = sanitizeFirestoreDocId(event.id);
        await deleteDoc(doc(db, 'shops', uid, 'heldBills', docId));
        break;
      }
      case 'upsert_khata': {
        const docId = sanitizeFirestoreDocId(event.tx.id);
        await setDoc(
          doc(db, 'shops', uid, 'khata', docId),
          stripUndefinedDeep(event.tx),
          { merge: true }
        );
        break;
      }
      case 'import_backup': {
        await pushAllLocalToCloud(uid);
        break;
      }
    }

    const stillOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (stillOffline) {
      callbacks.onStatusChange?.('offline_queued');
    } else {
      callbacks.onSynced?.(new Date().toISOString(), 'all');
    }
  } catch (err) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      callbacks.onStatusChange?.('offline_queued');
      return;
    }
    callbacks.onError?.(formatFirebaseError(err));
  }
}

/**
 * Starts real-time Firestore listeners + outbound local-mutation mirroring
 * for the signed-in shop owner (`uid`). Returns a cleanup stop() function.
 */
export function startRealtimeCloudSync(
  uid: string,
  callbacks: CloudSyncCallbacks = {}
): () => void {
  const db = getDbOrThrow();
  const unsubscribers: Unsubscribe[] = [];

  callbacks.onStatusChange?.(
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? 'offline_queued'
      : 'connecting'
  );

  // Register outbound mirror on LocalStorageRepository
  localStorageRepo.setCloudMutationListener((event) => {
    void mirrorOutboundMutation(db, uid, event, callbacks);
  });

  const handleSnapshotError = (err: unknown) => {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      callbacks.onStatusChange?.('offline_queued');
      return;
    }
    callbacks.onError?.(formatFirebaseError(err));
  };

  const markSynced = (collectionName: SyncedCollectionName, fromCache: boolean) => {
    const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (offline || fromCache) {
      callbacks.onStatusChange?.(offline ? 'offline_queued' : 'synced');
    } else {
      callbacks.onSynced?.(new Date().toISOString(), collectionName);
    }
  };

  // Track whether remote collection has ever had data so an empty new cloud account
  // never wipes existing local inventory on first sign-in.
  let seenRemoteProducts = false;
  let seenRemoteCustomers = false;
  let seenRemoteHeldBills = false;

  // 1. Settings listener (shops/{uid}/meta/settings)
  unsubscribers.push(
    onSnapshot(
      doc(db, 'shops', uid, 'meta', 'settings'),
      (snap) => {
        if (snap.exists()) {
          localStorageRepo.applyRemoteSettings(snap.data());
          dispatchSyncUpdatedEvent('settings');
        }
        markSynced('settings', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  // 2. Products listener (shops/{uid}/products)
  unsubscribers.push(
    onSnapshot(
      collection(db, 'shops', uid, 'products'),
      (snap) => {
        const hasRemovals = snap.docChanges().some((c) => c.type === 'removed');
        if (!snap.empty || seenRemoteProducts || hasRemovals) {
          if (!snap.empty) {
            seenRemoteProducts = true;
          }
          const remoteProducts = snap.docs.map((d) => d.data());
          localStorageRepo.applyRemoteProducts(remoteProducts);
          dispatchSyncUpdatedEvent('products');
        }
        markSynced('products', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  // 3. Customers listener (shops/{uid}/customers)
  unsubscribers.push(
    onSnapshot(
      collection(db, 'shops', uid, 'customers'),
      (snap) => {
        const hasRemovals = snap.docChanges().some((c) => c.type === 'removed');
        if (!snap.empty || seenRemoteCustomers || hasRemovals) {
          if (!snap.empty) {
            seenRemoteCustomers = true;
          }
          const remoteCustomers = snap.docs.map((d) => d.data());
          localStorageRepo.applyRemoteCustomers(remoteCustomers);
          dispatchSyncUpdatedEvent('customers');
        }
        markSynced('customers', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  // 4. Held Bills listener (shops/{uid}/heldBills)
  unsubscribers.push(
    onSnapshot(
      collection(db, 'shops', uid, 'heldBills'),
      (snap) => {
        const hasRemovals = snap.docChanges().some((c) => c.type === 'removed');
        if (!snap.empty || seenRemoteHeldBills || hasRemovals) {
          if (!snap.empty) {
            seenRemoteHeldBills = true;
          }
          const remoteBills = snap.docs.map((d) => d.data());
          localStorageRepo.applyRemoteHeldBills(remoteBills);
          dispatchSyncUpdatedEvent('heldBills');
        }
        markSynced('heldBills', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  // 5. Recent Invoices listener (quota-safe latest 250)
  unsubscribers.push(
    onSnapshot(
      query(
        collection(db, 'shops', uid, 'invoices'),
        orderBy('timestamp', 'desc'),
        limit(RECENT_SYNC_LIMIT)
      ),
      (snap) => {
        if (!snap.empty) {
          const remoteInvoices = snap.docs.map((d) => d.data());
          localStorageRepo.mergeRemoteInvoices(remoteInvoices, false);
          dispatchSyncUpdatedEvent('invoices');
        }
        markSynced('invoices', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  // 6. Recent Khata listener (quota-safe latest 250)
  unsubscribers.push(
    onSnapshot(
      query(
        collection(db, 'shops', uid, 'khata'),
        orderBy('timestamp', 'desc'),
        limit(RECENT_SYNC_LIMIT)
      ),
      (snap) => {
        if (!snap.empty) {
          const remoteKhata = snap.docs.map((d) => d.data());
          localStorageRepo.mergeRemoteKhataTransactions(remoteKhata, false);
          dispatchSyncUpdatedEvent('khata');
        }
        markSynced('khata', snap.metadata.fromCache);
      },
      handleSnapshotError
    )
  );

  return () => {
    localStorageRepo.setCloudMutationListener(null);
    for (const unsub of unsubscribers) {
      try {
        unsub();
      } catch {
        // Ignore teardown errors
      }
    }
  };
}

/**
 * Uploads all existing local shop data to Firestore using chunked writeBatch (<= 400 docs/batch).
 */
export async function pushAllLocalToCloud(uid: string): Promise<PushCloudSummary> {
  const db = getDbOrThrow();
  const backup = localStorageRepo.exportBackup();
  const ops: BatchWriteOp[] = [];

  ops.push({
    ref: doc(db, 'shops', uid, 'meta', 'settings'),
    data: stripUndefinedDeep(backup.settings) as unknown as Record<string, unknown>,
  });

  for (const product of backup.products) {
    ops.push({
      ref: doc(db, 'shops', uid, 'products', sanitizeFirestoreDocId(product.barcode)),
      data: stripUndefinedDeep(product) as unknown as Record<string, unknown>,
    });
  }

  for (const customer of backup.customers) {
    ops.push({
      ref: doc(db, 'shops', uid, 'customers', sanitizeFirestoreDocId(customer.mobile)),
      data: stripUndefinedDeep(customer) as unknown as Record<string, unknown>,
    });
  }

  for (const invoice of backup.invoices) {
    ops.push({
      ref: doc(db, 'shops', uid, 'invoices', sanitizeFirestoreDocId(invoice.invoiceId)),
      data: stripUndefinedDeep(invoice) as unknown as Record<string, unknown>,
    });
  }

  for (const bill of backup.heldBills ?? []) {
    ops.push({
      ref: doc(db, 'shops', uid, 'heldBills', sanitizeFirestoreDocId(bill.id)),
      data: stripUndefinedDeep(bill) as unknown as Record<string, unknown>,
    });
  }

  for (const tx of backup.khataTransactions ?? []) {
    ops.push({
      ref: doc(db, 'shops', uid, 'khata', sanitizeFirestoreDocId(tx.id)),
      data: stripUndefinedDeep(tx) as unknown as Record<string, unknown>,
    });
  }

  return commitChunkedSetOps(db, ops);
}

/**
 * Pulls full cloud shop state into LocalStorageRepository (ideal when setting up a second device).
 */
export async function pullAllCloudToLocal(uid: string): Promise<PullCloudSummary> {
  const db = getDbOrThrow();

  const [
    settingsSnap,
    productsSnap,
    customersSnap,
    heldBillsSnap,
    invoicesSnap,
    khataSnap,
  ] = await Promise.all([
    getDoc(doc(db, 'shops', uid, 'meta', 'settings')),
    getDocs(collection(db, 'shops', uid, 'products')),
    getDocs(collection(db, 'shops', uid, 'customers')),
    getDocs(collection(db, 'shops', uid, 'heldBills')),
    getDocs(
      query(
        collection(db, 'shops', uid, 'invoices'),
        orderBy('timestamp', 'desc'),
        limit(RECENT_SYNC_LIMIT)
      )
    ),
    getDocs(
      query(
        collection(db, 'shops', uid, 'khata'),
        orderBy('timestamp', 'desc'),
        limit(RECENT_SYNC_LIMIT)
      )
    ),
  ]);

  let settingsLoaded = false;
  if (settingsSnap.exists()) {
    localStorageRepo.applyRemoteSettings(settingsSnap.data());
    settingsLoaded = true;
  }

  const products = !productsSnap.empty
    ? localStorageRepo.applyRemoteProducts(productsSnap.docs.map((d) => d.data()))
    : localStorageRepo.listProducts();

  const customers = localStorageRepo.applyRemoteCustomers(
    customersSnap.docs.map((d) => d.data())
  );

  const heldBills = localStorageRepo.applyRemoteHeldBills(
    heldBillsSnap.docs.map((d) => d.data())
  );

  const invoices = localStorageRepo.mergeRemoteInvoices(
    invoicesSnap.docs.map((d) => d.data()),
    !invoicesSnap.empty
  );

  const khata = localStorageRepo.mergeRemoteKhataTransactions(
    khataSnap.docs.map((d) => d.data()),
    !khataSnap.empty
  );

  dispatchSyncUpdatedEvent('all');

  return {
    settingsLoaded,
    productsCount: products.length,
    customersCount: customers.length,
    invoicesCount: invoices.length,
    heldBillsCount: heldBills.length,
    khataCount: khata.length,
  };
}
