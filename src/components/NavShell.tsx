import type { ReactNode } from 'react';
import {
  AlertCircle,
  BookOpen,
  BookUser,
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  Lock,
  Package,
  ReceiptText,
  RefreshCw,
  ScanBarcode,
  Settings,
  Store,
  Unlock,
} from 'lucide-react';
import type { AppRoute, ShopSettings } from '../types/pos';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePwaInstall } from '../hooks/usePwaInstall';
import { useCloudSync } from './CloudSyncContext';
import { useOwnerAuth } from './OwnerAuthContext';
import { PwaStatusBar } from './PwaStatusBar';

interface NavShellProps {
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenCloudSync: () => void;
  settings: ShopSettings;
  lowStockAlertCount: number;
  khataDueCustomersCount: number;
  children: ReactNode;
}

interface NavItem {
  id: AppRoute;
  label: string;
  mobileLabel: string;
  icon: typeof ScanBarcode;
}

const PRIMARY_NAV_ITEMS: readonly NavItem[] = [
  { id: 'pos', label: 'POS Counter', mobileLabel: 'POS', icon: ScanBarcode },
  { id: 'inventory', label: 'Inventory', mobileLabel: 'Inventory', icon: Package },
  { id: 'history', label: 'Bills History', mobileLabel: 'Bills', icon: ReceiptText },
  { id: 'khata', label: 'Khata', mobileLabel: 'Khata', icon: BookUser },
  { id: 'settings', label: 'Settings', mobileLabel: 'Settings', icon: Settings },
] as const;

export function NavShell({
  activeRoute,
  onNavigate,
  onOpenCloudSync,
  settings,
  lowStockAlertCount,
  khataDueCustomersCount,
  children,
}: NavShellProps) {
  const { isPinEnabled, isOwnerUnlocked, lockOwnerMode, openUnlockPrompt } =
    useOwnerAuth();
  const isOnline = useOnlineStatus();
  const { isInstallable, isInstalled, promptInstall } = usePwaInstall();
  const { firebaseConfigured, user, syncStatus } = useCloudSync();

  const syncPill = (() => {
    if (!firebaseConfigured || !user) {
      return {
        label: firebaseConfigured ? 'Sign In' : 'Local Only',
        shortLabel: firebaseConfigured ? 'Sign In' : 'Local',
        cls: 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
        icon: firebaseConfigured ? Cloud : CloudOff,
        spinning: false,
      };
    }
    switch (syncStatus) {
      case 'synced':
        return {
          label: 'Cloud Synced ✓',
          shortLabel: 'Synced',
          cls: 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100',
          icon: CheckCircle2,
          spinning: false,
        };
      case 'syncing':
      case 'connecting':
        return {
          label: syncStatus === 'connecting' ? 'Connecting...' : 'Syncing...',
          shortLabel: 'Syncing',
          cls: 'border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100',
          icon: RefreshCw,
          spinning: true,
        };
      case 'offline_queued':
        return {
          label: 'Offline (Queued)',
          shortLabel: 'Queued',
          cls: 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100',
          icon: CloudOff,
          spinning: false,
        };
      case 'error':
        return {
          label: 'Sync Error',
          shortLabel: 'Error',
          cls: 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100',
          icon: AlertCircle,
          spinning: false,
        };
      default:
        return {
          label: 'Local Only',
          shortLabel: 'Local',
          cls: 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100',
          icon: CloudOff,
          spinning: false,
        };
    }
  })();

  const SyncPillIcon = syncPill.icon;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Desktop / Tablet Persistent Left Sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-200 bg-white lg:flex print:hidden">
        {/* Brand & Live Shop Header */}
        <div className="border-b border-slate-200 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
              <ScanBarcode aria-hidden="true" className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p
                data-testid="sidebar-shop-name"
                className="truncate text-sm font-bold tracking-tight text-slate-900"
                title={settings.shopName}
              >
                {settings.shopName}
              </p>
              <p className="truncate text-xs text-slate-500">MallScan POS</p>
            </div>
          </div>

          <button
            type="button"
            data-testid="nav-cloud-sync-pill"
            onClick={onOpenCloudSync}
            title="Open Multi-Device Cloud Sync settings"
            className={`mt-2.5 inline-flex h-7 max-w-full items-center gap-1.5 rounded-md border px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${syncPill.cls}`}
          >
            <SyncPillIcon
              aria-hidden="true"
              className={`h-3.5 w-3.5 shrink-0 ${syncPill.spinning ? 'animate-spin' : ''}`}
            />
            <span className="truncate whitespace-nowrap">{syncPill.label}</span>
          </button>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Main navigation" className="flex-1 space-y-1 p-3">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`flex h-11 w-full items-center justify-between gap-3 rounded-lg px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3 whitespace-nowrap">
                  <Icon
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? 'text-indigo-600' : 'text-slate-500'
                    }`}
                  />
                  <span>{item.label}</span>
                </span>
                {item.id === 'inventory' && lowStockAlertCount > 0 && (
                  <span
                    aria-label={`${lowStockAlertCount} stock alerts`}
                    className="font-mono text-xs font-semibold text-amber-700 tabular-nums"
                  >
                    {lowStockAlertCount}
                  </span>
                )}
                {item.id === 'khata' && khataDueCustomersCount > 0 && (
                  <span
                    data-testid="nav-khata-due-badge"
                    aria-label={`${khataDueCustomersCount} customers with pending Khata`}
                    className="rounded-md bg-amber-100 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-800 tabular-nums"
                  >
                    {khataDueCustomersCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Shop Status Summary, Owner Mode Lock & Phase 0 Blueprint Docs Link */}
        <div className="border-t border-slate-200 p-3 space-y-1.5">
          {isPinEnabled && (
            <button
              type="button"
              data-testid="nav-owner-lock-btn"
              onClick={() =>
                isOwnerUnlocked
                  ? lockOwnerMode()
                  : openUnlockPrompt('Enter 4-digit Owner PIN to unlock Owner Mode.')
              }
              className={`flex h-10 w-full items-center justify-between gap-2 rounded-lg border px-3 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                isOwnerUnlocked
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2 truncate">
                {isOwnerUnlocked ? (
                  <Unlock aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                ) : (
                  <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                )}
                <span className="truncate">
                  {isOwnerUnlocked ? 'Owner Unlocked' : 'Staff Mode'}
                </span>
              </span>
              <span className="shrink-0 rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide">
                {isOwnerUnlocked ? 'Lock' : 'Unlock'}
              </span>
            </button>
          )}
          {isInstallable && !isInstalled && (
            <button
              type="button"
              data-testid="nav-install-app-btn"
              onClick={() => void promptInstall()}
              className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
              <span className="whitespace-nowrap">Install App</span>
            </button>
          )}
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs text-slate-500">
            <span className="flex min-w-0 items-center gap-2">
              <Store aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <span className="truncate">
                {settings.enableGst ? 'GST Billing On' : 'Non-GST Mode'}
              </span>
            </span>
            <span
              data-testid="nav-connectivity-dot"
              title={isOnline ? 'Online' : 'Offline Mode'}
              aria-label={isOnline ? 'Online' : 'Offline Mode'}
              className={`h-2 w-2 shrink-0 rounded-full ${
                isOnline ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('docs')}
            aria-current={activeRoute === 'docs' ? 'page' : undefined}
            className={`flex h-10 w-full items-center gap-2.5 rounded-lg px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
              activeRoute === 'docs'
                ? 'bg-slate-100 text-slate-900'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
            }`}
          >
            <BookOpen aria-hidden="true" className="h-4 w-4 shrink-0" />
            <span className="whitespace-nowrap">Blueprint Docs</span>
          </button>
        </div>
      </aside>

      {/* Mobile Compact Top Header */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 lg:hidden print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
            <ScanBarcode aria-hidden="true" className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-slate-900">
              {settings.shopName}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            data-testid="mobile-cloud-sync-pill"
            onClick={onOpenCloudSync}
            aria-label={`Cloud sync status: ${syncPill.label}`}
            className={`inline-flex h-9 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-semibold transition-colors whitespace-nowrap ${syncPill.cls}`}
          >
            <SyncPillIcon
              aria-hidden="true"
              className={`h-3.5 w-3.5 shrink-0 ${syncPill.spinning ? 'animate-spin' : ''}`}
            />
            <span>{syncPill.shortLabel}</span>
          </button>
          {isInstallable && !isInstalled && (
            <button
              type="button"
              data-testid="mobile-install-app-btn"
              onClick={() => void promptInstall()}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-2.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap"
            >
              <Download aria-hidden="true" className="h-3.5 w-3.5" />
              <span>Install</span>
            </button>
          )}
          {isPinEnabled && (
            <button
              type="button"
              data-testid="mobile-owner-lock-btn"
              onClick={() =>
                isOwnerUnlocked
                  ? lockOwnerMode()
                  : openUnlockPrompt('Enter 4-digit Owner PIN to unlock Owner Mode.')
              }
              aria-label={isOwnerUnlocked ? 'Lock Owner Mode' : 'Unlock Owner Mode'}
              className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                isOwnerUnlocked
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-amber-200 bg-amber-50 text-amber-900'
              }`}
            >
              {isOwnerUnlocked ? (
                <Unlock aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
              ) : (
                <Lock aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
              )}
              <span>{isOwnerUnlocked ? 'Lock' : 'Staff'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate(activeRoute === 'docs' ? 'inventory' : 'docs')}
            aria-label={activeRoute === 'docs' ? 'Return to Inventory' : 'Open Blueprint Docs'}
            className={`inline-flex h-10 shrink-0 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap ${
              activeRoute === 'docs'
                ? 'border-indigo-200 bg-indigo-50 text-indigo-700'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <BookOpen aria-hidden="true" className="h-3.5 w-3.5" />
            <span>Docs</span>
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="min-w-0 pb-20 lg:pb-0 lg:pl-64 print:p-0">
        <PwaStatusBar />
        {children}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (5 items, 44px+ touch targets) */}
      <nav
        aria-label="Mobile navigation"
        data-testid="mobile-bottom-nav"
        className="fixed inset-x-0 bottom-0 z-30 grid h-16 grid-cols-5 border-t border-slate-200 bg-white lg:hidden print:hidden"
      >
        {PRIMARY_NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`mobile-nav-${item.id}`}
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`flex min-h-[44px] min-w-0 flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors ${
                isActive ? 'text-indigo-600' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <Icon aria-hidden="true" className="h-5 w-5 shrink-0" />
              <span className="truncate whitespace-nowrap">{item.mobileLabel}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
