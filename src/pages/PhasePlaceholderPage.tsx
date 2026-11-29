import { ArrowRight, Package, ReceiptText, ScanBarcode, Settings } from 'lucide-react';
import type { AppRoute, ShopSettings } from '../types/pos';

interface PhasePlaceholderPageProps {
  mode: 'pos' | 'history';
  skuCount: number;
  settings: ShopSettings;
  onNavigate: (route: AppRoute) => void;
}

export function PhasePlaceholderPage({
  mode,
  skuCount,
  settings,
  onNavigate,
}: PhasePlaceholderPageProps) {
  const isPos = mode === 'pos';

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-8 sm:py-10">
      <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            {isPos ? (
              <ScanBarcode aria-hidden="true" className="h-6 w-6" />
            ) : (
              <ReceiptText aria-hidden="true" className="h-6 w-6" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-indigo-600">
              {isPos ? 'Scheduled for Phase 2–4' : 'Scheduled for Phase 5'}
            </p>
            <h1 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {isPos
                ? 'POS Counter — Ready for Phase 2'
                : 'Bills History & Daily Summary — Ready for Phase 5'}
            </h1>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              {isPos
                ? 'Phase 1 has established your shop profile, persistence repository, and scannable Indian retail catalog. Phase 2 will unlock the mandatory +91 customer mobile gate, live camera scanner, USB HID listener, and manual quick search.'
                : 'Once checkout invoicing (Phase 4) and dual-mode WhatsApp/SMS/Webhook delivery (Phase 5) are enabled, every issued bill will appear here with 1-tap receipt resend and daily revenue analytics.'}
            </p>
          </div>
        </div>

        {/* Live Store Readiness Summary */}
        <div className="mt-6 grid grid-cols-1 gap-3 border-t border-slate-200 pt-6 sm:grid-cols-3">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="text-xs text-slate-500">Active Store</p>
            <p className="mt-1 truncate text-sm font-semibold text-slate-900">
              {settings.shopName}
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="text-xs text-slate-500">Catalog Ready</p>
            <p className="mt-1 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
              {skuCount} SKUs loaded
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3">
            <p className="text-xs text-slate-500">Tax & Delivery Mode</p>
            <p className="mt-1 text-sm font-semibold text-slate-900">
              {settings.enableGst ? 'GST On' : 'GST Off'} ·{' '}
              {settings.deliveryMode === 'whatsapp_instant'
                ? 'WhatsApp'
                : settings.deliveryMode === 'sms_instant'
                  ? 'SMS'
                  : 'Webhook'}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
          >
            <Package aria-hidden="true" className="h-4 w-4" />
            <span>Manage Inventory</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
          >
            <Settings aria-hidden="true" className="h-4 w-4" />
            <span>Configure Shop Settings</span>
          </button>
        </div>
      </div>
    </div>
  );
}
