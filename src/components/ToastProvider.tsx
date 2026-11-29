import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'warning' | 'error' | 'info';

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  title: string;
  description?: string;
}

interface ToastContextValue {
  showToast: (variant: ToastVariant, title: string, description?: string) => void;
  dismissToast: (id: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used inside ToastProvider');
  }
  return ctx;
}

const VARIANT_STYLES: Record<
  ToastVariant,
  { container: string; iconColor: string; label: string }
> = {
  success: {
    container: 'border-emerald-200 bg-white text-slate-900',
    iconColor: 'text-emerald-600',
    label: 'Success',
  },
  warning: {
    container: 'border-amber-200 bg-white text-slate-900',
    iconColor: 'text-amber-600',
    label: 'Warning',
  },
  error: {
    container: 'border-rose-200 bg-white text-slate-900',
    iconColor: 'text-rose-600',
    label: 'Error',
  },
  info: {
    container: 'border-indigo-200 bg-white text-slate-900',
    iconColor: 'text-indigo-600',
    label: 'Info',
  },
};

function ToastIcon({ variant }: { variant: ToastVariant }) {
  const cls = `h-5 w-5 shrink-0 ${VARIANT_STYLES[variant].iconColor}`;
  switch (variant) {
    case 'success':
      return <CheckCircle2 aria-hidden="true" className={cls} />;
    case 'warning':
      return <AlertTriangle aria-hidden="true" className={cls} />;
    case 'error':
      return <XCircle aria-hidden="true" className={cls} />;
    case 'info':
    default:
      return <Info aria-hidden="true" className={cls} />;
  }
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (variant: ToastVariant, title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-3), { id, variant, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
    },
    []
  );

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="pointer-events-none fixed inset-x-4 top-4 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:top-auto sm:bottom-5 sm:right-5 sm:items-end print:hidden"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border p-3.5 shadow-md transition-all ${VARIANT_STYLES[toast.variant].container}`}
          >
            <ToastIcon variant={toast.variant} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-slate-900">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs leading-5 text-slate-600">{toast.description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label={`Dismiss notification: ${toast.title}`}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
