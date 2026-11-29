import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  PauseCircle,
  PlayCircle,
  ShoppingBag,
  StickyNote,
  Trash2,
  UserCheck,
  UserX,
  X,
} from 'lucide-react';
import type { HeldBill } from '../types/pos';
import { formatINR } from '../services/barcodeUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';

interface HeldBillsModalProps {
  open: boolean;
  heldBills: readonly HeldBill[];
  hasActiveCart: boolean;
  activeCartUnits: number;
  activeCartTotal: number;
  onResumeBill: (bill: HeldBill, mode: 'direct' | 'hold_current' | 'replace_current') => void;
  onDiscardBill: (id: string) => void;
  onClose: () => void;
}

function formatRelativeHeldTime(iso: string, nowMs: number): string {
  const heldMs = Date.parse(iso);
  if (Number.isNaN(heldMs)) return 'Just now';
  const diffSec = Math.max(0, Math.floor((nowMs - heldMs) / 1000));
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin === 1) return '1 min ago';
  if (diffMin < 60) return `${diffMin} mins ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr === 1) return '1 hr ago';
  if (diffHr < 24) return `${diffHr} hrs ago`;
  const diffDays = Math.floor(diffHr / 24);
  return diffDays === 1 ? '1 day ago' : `${diffDays} days ago`;
}

export function HeldBillsModal({
  open,
  heldBills,
  hasActiveCart,
  activeCartUnits,
  activeCartTotal,
  onResumeBill,
  onDiscardBill,
  onClose,
}: HeldBillsModalProps) {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [conflictTarget, setConflictTarget] = useState<HeldBill | null>(null);
  const [discardTargetId, setDiscardTargetId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConflictTarget(null);
      setDiscardTargetId(null);
      return;
    }
    setNowMs(Date.now());
    const interval = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (conflictTarget) {
          setConflictTarget(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [conflictTarget, onClose, open]);

  if (!open) {
    return null;
  }

  const handleResumeClick = (bill: HeldBill) => {
    if (hasActiveCart) {
      setConflictTarget(bill);
    } else {
      onResumeBill(bill, 'direct');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="held-bills-modal-title"
      data-testid="held-bills-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-amber-50/70 px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-700">
              <PauseCircle aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="held-bills-modal-title"
                className="text-base font-bold text-slate-900"
              >
                Held Bills Queue ({heldBills.length})
              </h2>
              <p className="text-xs text-slate-600">
                Resume a parked customer cart right where you left off.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close held bills queue"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {/* Active Cart Conflict Prompt */}
        {conflictTarget && (
          <div
            data-testid="resume-conflict-banner"
            className="border-b border-amber-200 bg-amber-50 px-5 py-4"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle
                aria-hidden="true"
                className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-slate-900">
                  Active cart on counter ({activeCartUnits}{' '}
                  {activeCartUnits === 1 ? 'item' : 'items'} ·{' '}
                  <span className="font-mono tabular-nums">
                    {formatINR(activeCartTotal)}
                  </span>
                  )
                </p>
                <p className="mt-0.5 text-xs text-slate-600">
                  Choose what to do with the current cart before resuming{' '}
                  <span className="font-semibold text-slate-900">
                    {conflictTarget.customer.isGuest
                      ? 'Walk-in Guest'
                      : conflictTarget.customer.name ||
                        formatIndianMobileDisplay(conflictTarget.customer.mobile)}
                  </span>
                  &rsquo;s bill:
                </p>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const target = conflictTarget;
                      setConflictTarget(null);
                      onResumeBill(target, 'hold_current');
                    }}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                  >
                    <PauseCircle aria-hidden="true" className="h-4 w-4" />
                    <span>Hold Current Cart &amp; Resume This One</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = conflictTarget;
                      setConflictTarget(null);
                      onResumeBill(target, 'replace_current');
                    }}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                  >
                    <span>Replace Current Cart</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setConflictTarget(null)}
                    className="inline-flex h-10 items-center rounded-lg px-3 text-xs font-semibold text-slate-600 hover:bg-amber-100/70"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Held Bills List */}
        <div className="flex-1 overflow-y-auto p-5">
          {heldBills.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-center">
              <PauseCircle aria-hidden="true" className="h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-900">No parked bills</p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
                Tap <span className="font-semibold text-amber-700">Hold Bill</span> in the
                Live Cart when a customer steps away so you can bill the next shopper right away.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {heldBills.map((bill) => {
                const totalUnits = bill.items.reduce((sum, item) => sum + item.quantity, 0);
                const isConfirmingDiscard = discardTargetId === bill.id;
                const itemPreview = bill.items
                  .slice(0, 3)
                  .map((i) => `${i.name} ×${i.quantity}`)
                  .join(', ');
                const extraCount = Math.max(0, bill.items.length - 3);

                return (
                  <article
                    key={bill.id}
                    data-testid={`held-bill-card-${bill.id}`}
                    className="rounded-xl border border-slate-200 bg-white p-4 transition-colors hover:border-slate-300"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-start gap-2.5">
                        <div
                          className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                            bill.customer.isGuest
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-emerald-100 text-emerald-700'
                          }`}
                        >
                          {bill.customer.isGuest ? (
                            <UserX aria-hidden="true" className="h-4 w-4" />
                          ) : (
                            <UserCheck aria-hidden="true" className="h-4 w-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                            <p className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                              {bill.customer.isGuest || !bill.customer.mobile
                                ? 'Walk-in Guest'
                                : formatIndianMobileDisplay(bill.customer.mobile)}
                            </p>
                            {!bill.customer.isGuest && bill.customer.name && (
                              <span className="truncate text-xs font-medium text-slate-600">
                                · {bill.customer.name}
                              </span>
                            )}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <Clock aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                              <span>{formatRelativeHeldTime(bill.heldAt, nowMs)}</span>
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <ShoppingBag
                                aria-hidden="true"
                                className="h-3.5 w-3.5 text-slate-400"
                              />
                              <span>
                                {totalUnits} {totalUnits === 1 ? 'item' : 'items'}
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <p className="text-base font-bold text-slate-900">
                          {formatINR(bill.grandTotal)}
                        </p>
                        {bill.billDiscount.value > 0 && (
                          <p className="text-[11px] font-medium text-emerald-700">
                            Disc:{' '}
                            {bill.billDiscount.type === 'percent'
                              ? `${bill.billDiscount.value}%`
                              : formatINR(bill.billDiscount.value)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Optional Note */}
                    {bill.note && (
                      <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs font-medium text-amber-900">
                        <StickyNote aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                        <span className="truncate">{bill.note}</span>
                      </div>
                    )}

                    {/* Item Preview */}
                    {itemPreview && (
                      <p className="mt-2.5 truncate text-xs text-slate-500">
                        {itemPreview}
                        {extraCount > 0 ? ` +${extraCount} more` : ''}
                      </p>
                    )}

                    {/* Action Row */}
                    {isConfirmingDiscard ? (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
                        <span className="text-xs font-semibold text-rose-800">
                          Discard this parked bill permanently?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDiscardTargetId(null)}
                            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            Keep
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDiscardTargetId(null);
                              onDiscardBill(bill.id);
                            }}
                            className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700"
                          >
                            Confirm Discard
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          onClick={() => setDiscardTargetId(bill.id)}
                          aria-label={`Discard held bill for ${
                            bill.customer.isGuest ? 'Walk-in Guest' : bill.customer.mobile
                          }`}
                          className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-50"
                        >
                          <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>Discard</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleResumeClick(bill)}
                          className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-700"
                        >
                          <PlayCircle aria-hidden="true" className="h-4 w-4" />
                          <span>Resume Bill</span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
