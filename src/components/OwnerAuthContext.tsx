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
import type { ShopSettings } from '../types/pos';
import { isValidPinHash } from '../services/pinAuthService';
import { OwnerPinModal } from './OwnerPinModal';
import { useToast } from './ToastProvider';

export type PinProtectionScope =
  | 'settings'
  | 'inventory'
  | 'refunds'
  | 'revenue'
  | 'always';

interface OwnerAuthContextValue {
  /** True when Owner PIN protection is turned on with a valid SHA-256 hash */
  isPinEnabled: boolean;
  /** True when Owner Mode is currently unlocked in memory */
  isOwnerUnlocked: boolean;
  /** True when Revenue totals should be masked in Staff Mode */
  shouldMaskRevenue: boolean;
  /** Immediately locks back to Staff Mode */
  lockOwnerMode: () => void;
  /** Marks Owner Mode unlocked in memory (used right after enabling PIN) */
  unlockOwnerMode: () => void;
  /** Opens the 4-digit Owner PIN prompt to manually unlock Owner Mode */
  openUnlockPrompt: (reasonLabel?: string) => void;
  /**
   * Executes actionCallback immediately if PIN is disabled, the scope is unprotected,
   * or Owner Mode is already unlocked; otherwise prompts for the 4-digit Owner PIN
   * and invokes actionCallback immediately upon verification.
   */
  requireOwnerAccess: (
    actionCallback: () => void,
    scope?: PinProtectionScope,
    reasonLabel?: string
  ) => void;
}

const INACTIVITY_AUTO_LOCK_MS = 15 * 60 * 1000;

const OwnerAuthContext = createContext<OwnerAuthContextValue | null>(null);

interface OwnerAuthProviderProps {
  settings: ShopSettings;
  children: ReactNode;
}

interface PendingPinRequest {
  reasonLabel: string;
  onSuccess: () => void;
}

export function OwnerAuthProvider({ settings, children }: OwnerAuthProviderProps) {
  const { showToast } = useToast();
  const [isOwnerUnlocked, setIsOwnerUnlocked] = useState<boolean>(false);
  const [pendingRequest, setPendingRequest] = useState<PendingPinRequest | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const isPinEnabled = Boolean(
    settings.ownerPinEnabled && isValidPinHash(settings.ownerPinHash)
  );

  // If PIN is disabled, clear any pending prompt and unlock flag cleanly
  useEffect(() => {
    if (!isPinEnabled) {
      setIsOwnerUnlocked(false);
      setPendingRequest(null);
    }
  }, [isPinEnabled]);

  const clearIdleTimer = useCallback(() => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  }, []);

  const scheduleIdleAutoLock = useCallback(() => {
    clearIdleTimer();
    if (!isPinEnabled || !isOwnerUnlocked) {
      return;
    }
    idleTimerRef.current = window.setTimeout(() => {
      setIsOwnerUnlocked(false);
      showToast(
        'info',
        'Owner mode auto-locked',
        'Locked to Staff Mode after 15 minutes of inactivity.'
      );
    }, INACTIVITY_AUTO_LOCK_MS);
  }, [clearIdleTimer, isOwnerUnlocked, isPinEnabled, showToast]);

  // 15-minute inactivity auto-lock listener while Owner Mode is unlocked
  useEffect(() => {
    if (!isPinEnabled || !isOwnerUnlocked) {
      clearIdleTimer();
      return;
    }

    scheduleIdleAutoLock();

    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastActivityRef.current < 10_000) {
        return;
      }
      lastActivityRef.current = now;
      scheduleIdleAutoLock();
    };

    window.addEventListener('pointerdown', handleUserActivity, { passive: true });
    window.addEventListener('keydown', handleUserActivity, { passive: true });
    window.addEventListener('touchstart', handleUserActivity, { passive: true });

    return () => {
      clearIdleTimer();
      window.removeEventListener('pointerdown', handleUserActivity);
      window.removeEventListener('keydown', handleUserActivity);
      window.removeEventListener('touchstart', handleUserActivity);
    };
  }, [clearIdleTimer, isOwnerUnlocked, isPinEnabled, scheduleIdleAutoLock]);

  const lockOwnerMode = useCallback(() => {
    setIsOwnerUnlocked(false);
    setPendingRequest(null);
    showToast('info', 'Staff Mode active', 'Protected shop controls now require Owner PIN.');
  }, [showToast]);

  const unlockOwnerMode = useCallback(() => {
    setIsOwnerUnlocked(true);
    lastActivityRef.current = Date.now();
  }, []);

  const isScopeProtected = useCallback(
    (scope: PinProtectionScope): boolean => {
      if (!isPinEnabled) return false;
      switch (scope) {
        case 'settings':
          return settings.pinProtectSettings !== false;
        case 'inventory':
          return settings.pinProtectInventoryEdit !== false;
        case 'refunds':
          return settings.pinProtectRefunds !== false;
        case 'revenue':
          return settings.pinProtectRevenue === true;
        case 'always':
          return true;
      }
    },
    [
      isPinEnabled,
      settings.pinProtectInventoryEdit,
      settings.pinProtectRefunds,
      settings.pinProtectRevenue,
      settings.pinProtectSettings,
    ]
  );

  const requireOwnerAccess = useCallback(
    (
      actionCallback: () => void,
      scope: PinProtectionScope = 'always',
      reasonLabel = 'Owner verification required to continue.'
    ) => {
      if (!isScopeProtected(scope) || isOwnerUnlocked) {
        actionCallback();
        return;
      }
      setPendingRequest({
        reasonLabel,
        onSuccess: actionCallback,
      });
    },
    [isOwnerUnlocked, isScopeProtected]
  );

  const openUnlockPrompt = useCallback(
    (reasonLabel = 'Enter Owner PIN to unlock protected actions.') => {
      if (!isPinEnabled || isOwnerUnlocked) {
        return;
      }
      setPendingRequest({
        reasonLabel,
        onSuccess: () => {
          showToast('success', 'Owner Mode unlocked', 'Auto-locks after 15 minutes idle.');
        },
      });
    },
    [isOwnerUnlocked, isPinEnabled, showToast]
  );

  const handlePinVerified = useCallback(() => {
    const callback = pendingRequest?.onSuccess;
    setIsOwnerUnlocked(true);
    lastActivityRef.current = Date.now();
    setPendingRequest(null);
    if (callback) {
      callback();
    }
  }, [pendingRequest]);

  const shouldMaskRevenue = Boolean(
    isPinEnabled && settings.pinProtectRevenue === true && !isOwnerUnlocked
  );

  const value = useMemo<OwnerAuthContextValue>(
    () => ({
      isPinEnabled,
      isOwnerUnlocked,
      shouldMaskRevenue,
      lockOwnerMode,
      unlockOwnerMode,
      openUnlockPrompt,
      requireOwnerAccess,
    }),
    [
      isPinEnabled,
      isOwnerUnlocked,
      shouldMaskRevenue,
      lockOwnerMode,
      unlockOwnerMode,
      openUnlockPrompt,
      requireOwnerAccess,
    ]
  );

  return (
    <OwnerAuthContext.Provider value={value}>
      {children}
      <OwnerPinModal
        open={pendingRequest !== null && isPinEnabled}
        storedHash={settings.ownerPinHash ?? ''}
        title="Owner PIN Required"
        subtitle={pendingRequest?.reasonLabel}
        onSuccess={handlePinVerified}
        onCancel={() => setPendingRequest(null)}
      />
    </OwnerAuthContext.Provider>
  );
}

export function useOwnerAuth(): OwnerAuthContextValue {
  const ctx = useContext(OwnerAuthContext);
  if (!ctx) {
    throw new Error('useOwnerAuth must be used inside an OwnerAuthProvider.');
  }
  return ctx;
}
