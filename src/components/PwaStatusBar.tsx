import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

/**
 * Renders a crisp, compact amber banner only when the device is offline.
 * Keeps the header completely clean when online.
 */
export function PwaStatusBar() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-mode-banner"
      className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-amber-950 print:hidden"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-2 text-xs font-semibold sm:text-sm">
          <WifiOff aria-hidden="true" className="h-4 w-4 shrink-0 text-amber-600" />
          <span>Offline Mode — Local POS, Scanner, PDF &amp; Khata Active</span>
        </div>
        <p className="text-[11px] font-medium text-amber-800 sm:text-xs">
          AI label scan &amp; hosted PDF links resume automatically once Wi-Fi returns.
        </p>
      </div>
    </div>
  );
}
