import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  clearFirebaseConfig,
  getActiveFirebaseConfig,
  initFirebaseIfConfigured,
  saveFirebaseConfig,
  type FirebaseConfigSource,
  type FirebaseWebConfig,
} from '../services/firebaseConfig';
import {
  formatFirebaseError,
  pullAllCloudToLocal,
  pushAllLocalToCloud,
  startRealtimeCloudSync,
  type CloudSyncStatus,
  type PullCloudSummary,
  type PushCloudSummary,
} from '../services/cloudSyncService';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export interface CloudSyncUser {
  uid: string;
  email: string;
  displayName: string;
}

interface CloudSyncContextValue {
  firebaseConfigured: boolean;
  configSource: FirebaseConfigSource;
  projectId: string | null;
  databaseId: string | null;
  user: CloudSyncUser | null;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: string | null;
  syncError: string | null;
  isBusy: boolean;
  saveConfigAndConnect: (cfg: FirebaseWebConfig) => Promise<void>;
  disconnectFirebase: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  signUpWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  triggerPushToCloud: () => Promise<PushCloudSummary>;
  triggerPullFromCloud: () => Promise<PullCloudSummary>;
}

const CloudSyncContext = createContext<CloudSyncContextValue | null>(null);

function mapFirebaseUser(user: User | null): CloudSyncUser | null {
  if (!user) return null;
  return {
    uid: user.uid,
    email: user.email ?? '',
    displayName: user.displayName ?? '',
  };
}

export function CloudSyncProvider({ children }: { children: ReactNode }) {
  const isOnline = useOnlineStatus();
  const initialActive = useMemo(() => getActiveFirebaseConfig(), []);

  const [configVersion, setConfigVersion] = useState(0);
  const [firebaseConfigured, setFirebaseConfigured] = useState<boolean>(
    initialActive.config !== null
  );
  const [configSource, setConfigSource] = useState<FirebaseConfigSource>(
    initialActive.source
  );
  const [projectId, setProjectId] = useState<string | null>(
    initialActive.config?.projectId ?? null
  );
  const [databaseId, setDatabaseId] = useState<string | null>(
    initialActive.config?.firestoreDatabaseId ?? null
  );
  const [user, setUser] = useState<CloudSyncUser | null>(null);
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('local_only');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  const stopSyncRef = useRef<(() => void) | null>(null);

  const stopActiveSync = useCallback(() => {
    if (stopSyncRef.current) {
      stopSyncRef.current();
      stopSyncRef.current = null;
    }
  }, []);

  // Attach Firebase Auth listener ONLY when valid config exists
  useEffect(() => {
    const active = getActiveFirebaseConfig();
    setFirebaseConfigured(active.config !== null);
    setConfigSource(active.source);
    setProjectId(active.config?.projectId ?? null);
    setDatabaseId(active.config?.firestoreDatabaseId ?? null);

    if (!active.config) {
      stopActiveSync();
      setUser(null);
      setSyncStatus('local_only');
      setSyncError(null);
      return;
    }

    const services = initFirebaseIfConfigured();
    if (!services) {
      stopActiveSync();
      setUser(null);
      setSyncStatus('error');
      setSyncError('Could not initialize Firebase with the saved configuration.');
      return;
    }

    const unsubscribeAuth = onAuthStateChanged(
      services.auth,
      (fbUser) => {
        const mapped = mapFirebaseUser(fbUser);
        setUser(mapped);
        if (!mapped) {
          stopActiveSync();
          setSyncStatus('local_only');
          setSyncError(null);
        }
      },
      (err) => {
        setSyncStatus('error');
        setSyncError(formatFirebaseError(err));
      }
    );

    return () => {
      unsubscribeAuth();
      stopActiveSync();
    };
  }, [configVersion, stopActiveSync]);

  // Attach real-time Firestore sync whenever signed in
  useEffect(() => {
    stopActiveSync();
    if (!firebaseConfigured || !user) {
      return;
    }

    try {
      setSyncError(null);
      stopSyncRef.current = startRealtimeCloudSync(user.uid, {
        onStatusChange: (status) => {
          setSyncStatus(status);
        },
        onSynced: (iso) => {
          setLastSyncedAt(iso);
          setSyncError(null);
          setSyncStatus(
            typeof navigator !== 'undefined' && navigator.onLine === false
              ? 'offline_queued'
              : 'synced'
          );
        },
        onError: (msg) => {
          setSyncError(msg);
          setSyncStatus('error');
        },
      });
    } catch (err) {
      setSyncError(formatFirebaseError(err));
      setSyncStatus('error');
    }

    return () => {
      stopActiveSync();
    };
  }, [firebaseConfigured, user, stopActiveSync]);

  // Reflect live offline/online state on sync status pill
  useEffect(() => {
    if (!user) return;
    if (!isOnline) {
      setSyncStatus('offline_queued');
    } else if (syncStatus === 'offline_queued') {
      setSyncStatus('synced');
    }
  }, [isOnline, user, syncStatus]);

  const saveConfigAndConnect = useCallback(async (cfg: FirebaseWebConfig) => {
    setIsBusy(true);
    setSyncError(null);
    try {
      await saveFirebaseConfig(cfg);
      setConfigVersion((v) => v + 1);
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const disconnectFirebase = useCallback(async () => {
    setIsBusy(true);
    setSyncError(null);
    try {
      stopActiveSync();
      const services = initFirebaseIfConfigured();
      if (services?.auth.currentUser) {
        try {
          await signOut(services.auth);
        } catch {
          // Proceed with clearing local config even if signOut fails offline
        }
      }
      await clearFirebaseConfig();
      setUser(null);
      setLastSyncedAt(null);
      setSyncStatus('local_only');
      setConfigVersion((v) => v + 1);
    } finally {
      setIsBusy(false);
    }
  }, [stopActiveSync]);

  const signInWithEmail = useCallback(async (email: string, password: string) => {
    const services = initFirebaseIfConfigured();
    if (!services) {
      throw new Error('Firebase is not configured yet.');
    }
    setIsBusy(true);
    setSyncError(null);
    try {
      await signInWithEmailAndPassword(services.auth, email.trim(), password);
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const signUpWithEmail = useCallback(async (email: string, password: string) => {
    const services = initFirebaseIfConfigured();
    if (!services) {
      throw new Error('Firebase is not configured yet.');
    }
    setIsBusy(true);
    setSyncError(null);
    try {
      await createUserWithEmailAndPassword(services.auth, email.trim(), password);
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    const services = initFirebaseIfConfigured();
    if (!services) {
      throw new Error('Firebase is not configured yet.');
    }
    setIsBusy(true);
    setSyncError(null);
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: 'select_account' });
      await signInWithPopup(services.auth, provider);
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, []);

  const signOutCloud = useCallback(async () => {
    const services = initFirebaseIfConfigured();
    setIsBusy(true);
    setSyncError(null);
    try {
      stopActiveSync();
      if (services) {
        await signOut(services.auth);
      }
      setUser(null);
      setSyncStatus('local_only');
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, [stopActiveSync]);

  const triggerPushToCloud = useCallback(async (): Promise<PushCloudSummary> => {
    if (!user) {
      throw new Error('Sign in to your shop account before uploading to cloud.');
    }
    setIsBusy(true);
    setSyncError(null);
    setSyncStatus('syncing');
    try {
      const summary = await pushAllLocalToCloud(user.uid);
      setLastSyncedAt(new Date().toISOString());
      setSyncStatus(
        typeof navigator !== 'undefined' && navigator.onLine === false
          ? 'offline_queued'
          : 'synced'
      );
      return summary;
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      setSyncStatus('error');
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, [user]);

  const triggerPullFromCloud = useCallback(async (): Promise<PullCloudSummary> => {
    if (!user) {
      throw new Error('Sign in to your shop account before pulling from cloud.');
    }
    setIsBusy(true);
    setSyncError(null);
    setSyncStatus('syncing');
    try {
      const summary = await pullAllCloudToLocal(user.uid);
      setLastSyncedAt(new Date().toISOString());
      setSyncStatus('synced');
      return summary;
    } catch (err) {
      const msg = formatFirebaseError(err);
      setSyncError(msg);
      setSyncStatus('error');
      throw new Error(msg);
    } finally {
      setIsBusy(false);
    }
  }, [user]);

  const value = useMemo<CloudSyncContextValue>(
    () => ({
      firebaseConfigured,
      configSource,
      projectId,
      databaseId,
      user,
      syncStatus,
      lastSyncedAt,
      syncError,
      isBusy,
      saveConfigAndConnect,
      disconnectFirebase,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOutCloud,
      triggerPushToCloud,
      triggerPullFromCloud,
    }),
    [
      firebaseConfigured,
      configSource,
      projectId,
      databaseId,
      user,
      syncStatus,
      lastSyncedAt,
      syncError,
      isBusy,
      saveConfigAndConnect,
      disconnectFirebase,
      signInWithEmail,
      signUpWithEmail,
      signInWithGoogle,
      signOutCloud,
      triggerPushToCloud,
      triggerPullFromCloud,
    ]
  );

  return (
    <CloudSyncContext.Provider value={value}>
      {children}
    </CloudSyncContext.Provider>
  );
}

export function useCloudSync(): CloudSyncContextValue {
  const ctx = useContext(CloudSyncContext);
  if (!ctx) {
    throw new Error('useCloudSync must be used within CloudSyncProvider.');
  }
  return ctx;
}
