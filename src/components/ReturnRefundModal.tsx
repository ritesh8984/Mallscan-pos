import { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  MessageCircle,
  Minus,
  PackageCheck,
  Plus,
  RotateCcw,
  Smartphone,
  X,
} from 'lucide-react';
import {
  RETURN_REASONS,
  type Invoice,
  type InvoiceReturnRecord,
  type PaymentMethod,
  type ReturnReason,
  type ShopSettings,
} from '../types/pos';
import { formatINR, isValidIndianMobile } from '../services/barcodeUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import { formatPaymentMethodLabel } from '../services/checkoutUtils';
import { buildWhatsAppUrl } from '../services/deliveryRouter';
import {
  calculateInvoiceReturnPreview,
  formatRefundWhatsAppMessage,
  getReturnableItems,
  processInvoiceReturn,
  shouldDefaultUnrestocked,
  type ReturnLineInput,
} from '../services/returnService';
import { storageRepo } from '../services/storageRepo';
import { useToast } from './ToastProvider';

interface ReturnRefundModalProps {
  invoice: Invoice | null;
  settings: ShopSettings;
  onReturnCompleted: (updatedInvoice: Invoice, restockedUnits: number) => void;
  onClose: () => void;
}

const REFUND_METHODS: ReadonlyArray<{
  id: PaymentMethod;
  label: string;
  icon: typeof Banknote;
}> = [
  { id: 'cash', label: 'Cash', icon: Banknote },
  { id: 'upi', label: 'UPI', icon: Smartphone },
  { id: 'card', label: 'Card', icon: CreditCard },
];

export function ReturnRefundModal({
  invoice,
  settings,
  onReturnCompleted,
  onClose,
}: ReturnRefundModalProps) {
  const { showToast } = useToast();

  const [selectedQtyMap, setSelectedQtyMap] = useState<Record<string, number>>({});
  const [restockMap, setRestockMap] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState<ReturnReason>('Customer Changed Mind');
  const [refundMethod, setRefundMethod] = useState<PaymentMethod>('cash');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [completedState, setCompletedState] = useState<{
    updatedInvoice: Invoice;
    returnRecord: InvoiceReturnRecord;
    restockedUnits: number;
  } | null>(null);

  const returnableLines = useMemo(
    () => (invoice ? getReturnableItems(invoice) : []),
    [invoice]
  );

  const invoiceId = invoice?.invoiceId ?? null;

  // Reset form state only when modal opens/closes or switches to a different invoice ID
  useEffect(() => {
    if (!invoiceId || !invoice) {
      setCompletedState(null);
      return;
    }
    const initQty: Record<string, number> = {};
    const initRestock: Record<string, boolean> = {};
    for (const item of invoice.items) {
      initQty[item.barcode] = 0;
      initRestock[item.barcode] = true;
    }
    setSelectedQtyMap(initQty);
    setRestockMap(initRestock);
    setReason('Customer Changed Mind');
    setRefundMethod(
      invoice.paymentMethod === 'khata'
        ? (invoice.paidNowMethod ?? 'cash')
        : invoice.paymentMethod
    );
    setSubmitting(false);
    setCompletedState(null);
    // Intentionally keyed on invoiceId so updating the same invoice after refund
    // preserves the post-refund confirmation & WhatsApp Refund Note view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [invoiceId]);

  useEffect(() => {
    if (!invoice) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [invoice, onClose]);

  const handleReasonChange = (nextReason: ReturnReason) => {
    setReason(nextReason);
    if (shouldDefaultUnrestocked(nextReason)) {
      setRestockMap((prev) => {
        const updated: Record<string, boolean> = {};
        for (const key of Object.keys(prev)) {
          updated[key] = false;
        }
        return updated;
      });
    } else {
      setRestockMap((prev) => {
        const updated: Record<string, boolean> = {};
        for (const key of Object.keys(prev)) {
          updated[key] = true;
        }
        return updated;
      });
    }
  };

  const activeReturnLines = useMemo<ReturnLineInput[]>(() => {
    return returnableLines
      .map((info) => ({
        barcode: info.item.barcode,
        qty: selectedQtyMap[info.item.barcode] ?? 0,
        restocked: restockMap[info.item.barcode] ?? true,
      }))
      .filter((line) => line.qty > 0);
  }, [restockMap, returnableLines, selectedQtyMap]);

  const preview = useMemo(() => {
    if (!invoice || activeReturnLines.length === 0) {
      return null;
    }
    try {
      return calculateInvoiceReturnPreview(invoice, activeReturnLines);
    } catch {
      return null;
    }
  }, [activeReturnLines, invoice]);

  const handleSelectAllRemaining = () => {
    const next: Record<string, number> = {};
    for (const info of returnableLines) {
      next[info.item.barcode] = info.remainingQty;
    }
    setSelectedQtyMap(next);
  };

  const handleClearSelection = () => {
    const next: Record<string, number> = {};
    for (const info of returnableLines) {
      next[info.item.barcode] = 0;
    }
    setSelectedQtyMap(next);
  };

  const handleConfirmRefund = () => {
    if (!invoice || submitting || activeReturnLines.length === 0) {
      return;
    }
    setSubmitting(true);
    try {
      const result = processInvoiceReturn({
        invoice,
        returnLines: activeReturnLines,
        refundMethod,
        reason,
        repo: storageRepo,
      });

      setCompletedState(result);
      onReturnCompleted(result.updatedInvoice, result.restockedUnits);
      showToast(
        'success',
        `Refund ${formatINR(result.returnRecord.totalRefund)} processed`,
        result.restockedUnits > 0
          ? `Restocked ${result.restockedUnits} ${
              result.restockedUnits === 1 ? 'unit' : 'units'
            } to inventory.`
          : 'Inventory stock left unchanged (not restocked).'
      );
    } catch (error) {
      showToast(
        'error',
        'Refund failed',
        error instanceof Error ? error.message : 'Unable to process refund.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const whatsAppRefundUrl = useMemo(() => {
    if (!completedState) return '';
    if (!isValidIndianMobile(completedState.updatedInvoice.customerMobile)) {
      return '';
    }
    try {
      const message = formatRefundWhatsAppMessage(
        completedState.updatedInvoice,
        completedState.returnRecord,
        settings
      );
      return buildWhatsAppUrl(completedState.updatedInvoice.customerMobile, message);
    } catch {
      return '';
    }
  }, [completedState, settings]);

  if (!invoice) {
    return null;
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="return-refund-modal-title"
      data-testid="return-refund-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div
          className={`flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 ${
            completedState ? 'bg-emerald-50/70' : 'bg-rose-50/50'
          }`}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                completedState
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-rose-100 text-rose-700'
              }`}
            >
              {completedState ? (
                <CheckCircle2 aria-hidden="true" className="h-5 w-5" />
              ) : (
                <RotateCcw aria-hidden="true" className="h-5 w-5" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="return-refund-modal-title"
                className="truncate text-base font-bold text-slate-900"
              >
                {completedState ? 'Refund Processed' : 'Return / Refund Items'}
              </h2>
              <p className="font-mono text-xs text-slate-600 tabular-nums">
                {invoice.invoiceId} ·{' '}
                {invoice.customerMobile
                  ? formatIndianMobileDisplay(invoice.customerMobile)
                  : 'Walk-in Guest'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close return and refund modal"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        {/* Post-Confirmation View */}
        {completedState ? (
          <div className="flex-1 overflow-y-auto p-5">
            <div
              data-testid="refund-confirmation-view"
              className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4"
            >
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-emerald-800">Refund ID</p>
                  <p
                    data-testid="completed-return-id"
                    className="mt-0.5 font-mono text-sm font-bold text-slate-900 tabular-nums"
                  >
                    {completedState.returnRecord.returnId}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-semibold text-emerald-800">Total Refunded</p>
                  <p
                    data-testid="completed-refund-amount"
                    className="mt-0.5 font-mono text-2xl font-bold text-emerald-800 tabular-nums"
                  >
                    {formatINR(completedState.returnRecord.totalRefund)}
                  </p>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-emerald-200/70 pt-3 text-xs text-slate-700">
                <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-semibold">
                  Mode: {formatPaymentMethodLabel(completedState.returnRecord.refundMethod)}
                </span>
                <span className="rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium">
                  Reason: {completedState.returnRecord.reason}
                </span>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-white px-2.5 py-1 font-mono font-semibold text-emerald-700 tabular-nums">
                  <PackageCheck aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>
                    {completedState.restockedUnits} restocked
                  </span>
                </span>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-slate-200 bg-white">
              <div className="border-b border-slate-100 px-4 py-2.5 text-xs font-semibold text-slate-500">
                Returned Items Summary
              </div>
              <div className="divide-y divide-slate-100">
                {completedState.returnRecord.items.map((item) => (
                  <div
                    key={item.barcode}
                    className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-slate-900">{item.name}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Qty returned: <span className="font-mono font-semibold">{item.returnedQty}</span> ·{' '}
                        {item.restocked ? (
                          <span className="font-medium text-emerald-700">Restocked to Inventory</span>
                        ) : (
                          <span className="font-medium text-amber-700">Not restocked</span>
                        )}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatINR(item.refundAmount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-5 flex flex-col gap-2.5">
              {whatsAppRefundUrl ? (
                <a
                  href={whatsAppRefundUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="send-refund-whatsapp-btn"
                  className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                >
                  <MessageCircle aria-hidden="true" className="h-4 w-4" />
                  <span>Send Refund Note on WhatsApp</span>
                </a>
              ) : (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-center text-xs text-slate-500">
                  Walk-in Guest bill — no customer +91 mobile attached for WhatsApp refund note.
                </p>
              )}

              <button
                type="button"
                onClick={onClose}
                className="flex h-11 w-full items-center justify-center rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white transition-colors hover:bg-slate-800"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Selection Form View */
          <>
            <div className="flex-1 space-y-4 overflow-y-auto p-5">
              {/* Quick Select All / Clear Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-700">
                  Select quantities to return
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleSelectAllRemaining}
                    className="inline-flex h-8 items-center rounded-md border border-indigo-200 bg-indigo-50 px-2.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Select All Remaining
                  </button>
                  {activeReturnLines.length > 0 && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      className="inline-flex h-8 items-center rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {/* Purchased Items List */}
              <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
                {returnableLines.map((info) => {
                  const qty = selectedQtyMap[info.item.barcode] ?? 0;
                  const restocked = restockMap[info.item.barcode] ?? true;
                  const exhausted = info.remainingQty <= 0;

                  return (
                    <div
                      key={info.item.barcode}
                      data-testid={`return-item-row-${info.item.barcode}`}
                      className={`p-3.5 ${exhausted ? 'bg-slate-50/70 opacity-65' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-slate-900">
                            {info.item.name}
                          </p>
                          <p className="mt-0.5 font-mono text-xs text-slate-500 tabular-nums">
                            Paid {formatINR(info.effectiveUnitPaid)}/unit · Purchased:{' '}
                            {info.purchasedQty}
                            {info.alreadyReturnedQty > 0
                              ? ` · Already returned: ${info.alreadyReturnedQty}`
                              : ''}
                            {' · '}
                            <span className="font-semibold text-slate-700">
                              Remaining: {info.remainingQty}
                            </span>
                          </p>
                        </div>

                        {/* Qty Stepper */}
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            disabled={exhausted || qty <= 0}
                            onClick={() =>
                              setSelectedQtyMap((prev) => ({
                                ...prev,
                                [info.item.barcode]: Math.max(0, (prev[info.item.barcode] ?? 0) - 1),
                              }))
                            }
                            aria-label={`Decrease return quantity for ${info.item.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Minus aria-hidden="true" className="h-4 w-4" />
                          </button>

                          <span
                            data-testid={`return-qty-${info.item.barcode}`}
                            className="min-w-[2rem] text-center font-mono text-sm font-bold text-slate-900 tabular-nums"
                          >
                            {qty}
                          </span>

                          <button
                            type="button"
                            disabled={exhausted || qty >= info.remainingQty}
                            onClick={() =>
                              setSelectedQtyMap((prev) => ({
                                ...prev,
                                [info.item.barcode]: Math.min(
                                  info.remainingQty,
                                  (prev[info.item.barcode] ?? 0) + 1
                                ),
                              }))
                            }
                            aria-label={`Increase return quantity for ${info.item.name}`}
                            className="flex h-10 w-10 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            <Plus aria-hidden="true" className="h-4 w-4" />
                          </button>
                        </div>
                      </div>

                      {/* Restock Checkbox */}
                      {!exhausted && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                          <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                            <input
                              type="checkbox"
                              checked={restocked}
                              onChange={(e) =>
                                setRestockMap((prev) => ({
                                  ...prev,
                                  [info.item.barcode]: e.target.checked,
                                }))
                              }
                              className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
                            />
                            <span>Restock to Inventory</span>
                          </label>
                          {qty > 0 && (
                            <span className="font-mono text-xs font-semibold text-rose-700 tabular-nums">
                              Refund:{' '}
                              {formatINR(
                                preview?.items.find((i) => i.barcode === info.item.barcode)
                                  ?.refundAmount ?? 0
                              )}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Reason Dropdown & Refund Mode Pills */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="return-reason-select"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Refund Reason
                  </label>
                  <select
                    id="return-reason-select"
                    value={reason}
                    onChange={(e) => handleReasonChange(e.target.value as ReturnReason)}
                    className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                  >
                    {RETURN_REASONS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  {shouldDefaultUnrestocked(reason) && (
                    <p className="mt-1 text-[11px] text-amber-700">
                      Restock unchecked automatically for damaged/expired items (you can still override).
                    </p>
                  )}
                </div>

                <div>
                  <span className="block text-xs font-semibold text-slate-700">
                    Refund Mode
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="Refund payment mode"
                    className="mt-1.5 grid grid-cols-3 gap-2"
                  >
                    {REFUND_METHODS.map((method) => {
                      const Icon = method.icon;
                      const selected = refundMethod === method.id;
                      return (
                        <button
                          key={method.id}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          onClick={() => setRefundMethod(method.id)}
                          className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                            selected
                              ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>{method.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Footer Totals & Confirm */}
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-4">
              <div className="flex items-baseline justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold text-slate-600">Total Refund</p>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                    {preview
                      ? `${preview.totalUnitsReturned} ${
                          preview.totalUnitsReturned === 1 ? 'unit' : 'units'
                        } · ${preview.restockedUnits} will restock`
                      : 'Select items above to calculate pro-rata refund'}
                  </p>
                </div>
                <p
                  data-testid="return-preview-total"
                  className="font-mono text-2xl font-bold text-rose-700 tabular-nums"
                >
                  {formatINR(preview?.totalRefund ?? 0)}
                </p>
              </div>

              <div className="mt-4 flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  data-testid="confirm-refund-btn"
                  disabled={!preview || submitting}
                  onClick={handleConfirmRefund}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-rose-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-rose-700 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <RotateCcw aria-hidden="true" className="h-4 w-4" />
                  <span>
                    {submitting
                      ? 'Processing...'
                      : `Confirm Refund (${formatINR(preview?.totalRefund ?? 0)})`}
                  </span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
