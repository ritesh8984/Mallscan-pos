import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Banknote,
  BookUser,
  CheckCircle2,
  CreditCard,
  Loader2,
  Phone,
  QrCode,
  ShieldCheck,
  Smartphone,
  User,
  X,
} from 'lucide-react';
import type {
  CartSummary,
  Customer,
  PaidNowMethod,
  PaymentMethod,
  ShopSettings,
} from '../types/pos';
import type { ActiveCustomerSession } from './CustomerCheckInCard';
import {
  formatINR,
  isValidIndianMobile,
  normalizeIndianMobile,
} from '../services/barcodeUtils';
import { roundMoney } from '../services/billingEngine';
import { formatInvoiceId } from '../services/invoiceService';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import { buildUpiPaymentUri, evaluateCashPayment } from '../services/checkoutUtils';

export interface CheckoutConfirmationPayload {
  paymentMethod: PaymentMethod;
  amountPaid?: number;
  paidNowMethod?: PaidNowMethod;
  khataNote?: string;
  overrideCustomer?: {
    mobile: string;
    name?: string;
  };
}

interface CheckoutModalProps {
  open: boolean;
  session: ActiveCustomerSession;
  summary: CartSummary;
  settings: ShopSettings;
  lookupCustomer: (mobile: string) => Customer | undefined;
  onClose: () => void;
  onConfirmPayment: (payload: CheckoutConfirmationPayload) => void;
}

const QUICK_CASH_DENOMINATIONS = [50, 100, 200, 500, 2000] as const;

const PAID_NOW_METHODS: readonly {
  id: PaidNowMethod;
  label: string;
  Icon: typeof Banknote;
}[] = [
  { id: 'cash', label: 'Cash', Icon: Banknote },
  { id: 'upi', label: 'UPI', Icon: Smartphone },
  { id: 'card', label: 'Card', Icon: CreditCard },
];

export function CheckoutModal({
  open,
  session,
  summary,
  settings,
  lookupCustomer,
  onClose,
  onConfirmPayment,
}: CheckoutModalProps) {
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('upi');
  const [cashReceivedInput, setCashReceivedInput] = useState<string>('');
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrLoading, setQrLoading] = useState<boolean>(false);
  const [qrError, setQrError] = useState<string | null>(null);
  const [isFinalizing, setIsFinalizing] = useState<boolean>(false);

  // Khata / Udhaar tab state
  const [khataGuestMobile, setKhataGuestMobile] = useState<string>('');
  const [khataGuestName, setKhataGuestName] = useState<string>('');
  const [khataPaidNowInput, setKhataPaidNowInput] = useState<string>('0');
  const [khataPaidNowMethod, setKhataPaidNowMethod] = useState<PaidNowMethod>('cash');
  const [khataNote, setKhataNote] = useState<string>('');

  const finalizeLockRef = useRef<boolean>(false);

  const invoiceIdPreview = useMemo(
    () => formatInvoiceId(settings.invoicePrefix, settings.nextInvoiceNumber),
    [settings.invoicePrefix, settings.nextInvoiceNumber]
  );

  const upiUri = useMemo(
    () =>
      buildUpiPaymentUri({
        upiId: settings.upiId,
        shopName: settings.shopName,
        amount: summary.grandTotal,
        invoiceId: invoiceIdPreview,
      }),
    [settings.upiId, settings.shopName, summary.grandTotal, invoiceIdPreview]
  );

  const cashEvaluation = useMemo(
    () => evaluateCashPayment(summary.grandTotal, cashReceivedInput),
    [summary.grandTotal, cashReceivedInput]
  );

  const effectiveKhataMobile = session.isGuest ? khataGuestMobile : session.mobile;
  const hasValidKhataMobile = isValidIndianMobile(effectiveKhataMobile);

  const khataCustomerRecord = useMemo(() => {
    if (!hasValidKhataMobile) return undefined;
    return lookupCustomer(effectiveKhataMobile);
  }, [effectiveKhataMobile, hasValidKhataMobile, lookupCustomer]);

  // Auto-fill guest name if typed mobile matches an existing Khata customer
  useEffect(() => {
    if (session.isGuest && khataCustomerRecord?.name && !khataGuestName.trim()) {
      setKhataGuestName(khataCustomerRecord.name);
    }
  }, [khataCustomerRecord, khataGuestName, session.isGuest]);

  const currentPendingKhata = Math.max(
    0,
    roundMoney(khataCustomerRecord?.creditBalance ?? session.creditBalance ?? 0)
  );

  const khataEvaluation = useMemo(() => {
    const payable = Math.max(0, roundMoney(summary.grandTotal));
    const maxPaidNow = Math.max(0, roundMoney(payable - 0.01));
    const trimmed = khataPaidNowInput.trim();
    const parsed = trimmed === '' ? 0 : Number(trimmed);
    const isNumberValid = Number.isFinite(parsed) && parsed >= 0;
    const paidNow = isNumberValid ? roundMoney(parsed) : 0;

    if (!hasValidKhataMobile) {
      return {
        paidNow: 0,
        addedToKhata: payable,
        newTotalDue: roundMoney(currentPendingKhata + payable),
        error: null as string | null,
        canConfirm: false,
      };
    }

    if (!isNumberValid) {
      return {
        paidNow: 0,
        addedToKhata: payable,
        newTotalDue: roundMoney(currentPendingKhata + payable),
        error: 'Enter a valid non-negative amount paid now.',
        canConfirm: false,
      };
    }

    if (payable <= 0) {
      return {
        paidNow: 0,
        addedToKhata: 0,
        newTotalDue: currentPendingKhata,
        error: 'Zero-value bills cannot be added to Khata.',
        canConfirm: false,
      };
    }

    if (paidNow >= payable) {
      return {
        paidNow,
        addedToKhata: 0,
        newTotalDue: currentPendingKhata,
        error: `Amount paid now must be less than ${formatINR(payable)} (max ${formatINR(maxPaidNow)}). Use Cash/UPI/Card for full payment.`,
        canConfirm: false,
      };
    }

    const addedToKhata = roundMoney(payable - paidNow);
    return {
      paidNow,
      addedToKhata,
      newTotalDue: roundMoney(currentPendingKhata + addedToKhata),
      error: null as string | null,
      canConfirm: addedToKhata > 0,
    };
  }, [currentPendingKhata, hasValidKhataMobile, khataPaidNowInput, summary.grandTotal]);

  // Reset modal state cleanly each time CheckoutModal opens
  useEffect(() => {
    if (!open) {
      return;
    }
    finalizeLockRef.current = false;
    setIsFinalizing(false);
    setPaymentMethod('upi');
    setCashReceivedInput('');
    setKhataGuestMobile('');
    setKhataGuestName('');
    setKhataPaidNowInput('0');
    setKhataPaidNowMethod('cash');
    setKhataNote('');
  }, [open]);

  // Escape key closes modal when not actively finalizing
  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !finalizeLockRef.current) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  // Generate dynamic UPI QR code whenever open + UPI tab active + valid URI
  useEffect(() => {
    if (!open || paymentMethod !== 'upi' || !upiUri) {
      setQrDataUrl(null);
      setQrError(null);
      setQrLoading(false);
      return;
    }

    let cancelled = false;
    setQrLoading(true);
    setQrError(null);

    QRCode.toDataURL(upiUri, {
      width: 224,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0F172A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setQrDataUrl(url);
          setQrLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setQrDataUrl(null);
          setQrError('Unable to generate UPI QR image. Confirm payment manually if received.');
          setQrLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [open, paymentMethod, upiUri]);

  if (!open) {
    return null;
  }

  const canConfirm =
    !isFinalizing &&
    summary.totalUnits > 0 &&
    (paymentMethod === 'cash'
      ? cashEvaluation.canConfirm
      : paymentMethod === 'khata'
        ? khataEvaluation.canConfirm
        : true);

  const handleConfirmClick = () => {
    // Hard ref + state lock prevents duplicate invoices on rapid double-clicks
    if (finalizeLockRef.current || isFinalizing || !canConfirm) {
      return;
    }
    finalizeLockRef.current = true;
    setIsFinalizing(true);
    try {
      if (paymentMethod === 'khata') {
        onConfirmPayment({
          paymentMethod: 'khata',
          amountPaid: khataEvaluation.paidNow,
          ...(khataEvaluation.paidNow > 0 ? { paidNowMethod: khataPaidNowMethod } : {}),
          ...(khataNote.trim() ? { khataNote: khataNote.trim() } : {}),
          ...(session.isGuest
            ? {
                overrideCustomer: {
                  mobile: effectiveKhataMobile,
                  name: khataGuestName.trim() || khataCustomerRecord?.name || undefined,
                },
              }
            : {}),
        });
      } else {
        onConfirmPayment({ paymentMethod });
      }
    } catch {
      finalizeLockRef.current = false;
      setIsFinalizing(false);
    }
  };

  const halfAmount = roundMoney(summary.grandTotal / 2);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="checkout-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-4 print:hidden"
    >
      <div className="flex max-h-[94vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header: Customer, Preview Invoice ID, Units, Grand Total */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                <span className="font-mono font-semibold text-indigo-700" data-testid="checkout-invoice-preview">
                  {invoiceIdPreview}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'items'}
                </span>
              </div>
              <h2
                id="checkout-modal-title"
                className="mt-0.5 text-lg font-bold tracking-tight text-slate-900"
              >
                Collect Payment
              </h2>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={isFinalizing}
              aria-label="Close checkout modal"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 disabled:opacity-50"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600">
                <User aria-hidden="true" className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {session.isGuest
                    ? hasValidKhataMobile && paymentMethod === 'khata'
                      ? formatIndianMobileDisplay(effectiveKhataMobile)
                      : 'Walk-in Guest'
                    : formatIndianMobileDisplay(session.mobile)}
                </p>
                <p className="truncate text-xs text-slate-500">
                  {session.isGuest
                    ? hasValidKhataMobile && paymentMethod === 'khata'
                      ? khataGuestName.trim() || 'Converting to Khata customer'
                      : 'No automated mobile receipt'
                    : session.name || 'Locked customer mobile'}
                </p>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <p className="text-[11px] font-medium text-slate-500">Payable Total</p>
              <p
                data-testid="checkout-grand-total"
                className="font-mono text-xl font-bold text-slate-900 tabular-nums"
              >
                {formatINR(summary.grandTotal)}
              </p>
            </div>
          </div>
        </div>

        {/* Payment Method Selector + Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <div
            role="tablist"
            aria-label="Payment method"
            className="grid grid-cols-4 gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
          >
            {(
              [
                { id: 'upi', label: 'UPI', Icon: QrCode },
                { id: 'cash', label: 'Cash', Icon: Banknote },
                { id: 'card', label: 'Card', Icon: CreditCard },
                { id: 'khata', label: 'Khata', Icon: BookUser },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = paymentMethod === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  data-testid={`payment-tab-${id}`}
                  aria-selected={active}
                  onClick={() => setPaymentMethod(id)}
                  className={`flex h-11 items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors whitespace-nowrap sm:text-sm ${
                    active
                      ? id === 'khata'
                        ? 'bg-white text-amber-800 shadow-xs'
                        : 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {/* UPI TAB */}
          {paymentMethod === 'upi' && (
            <div className="mt-4" role="tabpanel" aria-label="UPI payment">
              {upiUri ? (
                <div className="flex flex-col items-center rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-5 text-center">
                  <div className="flex h-[228px] w-[228px] items-center justify-center rounded-xl border border-slate-200 bg-white p-2.5">
                    {qrLoading ? (
                      <div className="flex flex-col items-center gap-2 text-slate-500">
                        <Loader2 aria-hidden="true" className="h-6 w-6 animate-spin text-indigo-600" />
                        <span className="text-xs font-medium">Generating UPI QR...</span>
                      </div>
                    ) : qrDataUrl ? (
                      <img
                        src={qrDataUrl}
                        alt={`UPI QR code for ${formatINR(summary.grandTotal)} to ${settings.upiId}`}
                        data-testid="upi-qr-image"
                        className="h-[208px] w-[208px] object-contain"
                      />
                    ) : (
                      <p className="px-3 text-xs text-rose-600">
                        {qrError || 'QR preview unavailable'}
                      </p>
                    )}
                  </div>

                  <p className="mt-3 font-mono text-lg font-bold text-slate-900 tabular-nums">
                    {formatINR(summary.grandTotal)}
                  </p>
                  <p
                    data-testid="checkout-upi-id"
                    className="mt-0.5 font-mono text-xs font-semibold text-indigo-700"
                  >
                    {settings.upiId}
                  </p>
                  <p className="mt-1.5 max-w-xs text-xs text-slate-500">
                    Scan with Google Pay, PhonePe, Paytm, or BHIM UPI, then confirm once received.
                  </p>
                </div>
              ) : (
                <div
                  data-testid="upi-missing-notice"
                  className="rounded-xl border border-amber-200 bg-amber-50 p-4"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      aria-hidden="true"
                      className="mt-0.5 h-5 w-5 shrink-0 text-amber-600"
                    />
                    <div>
                      <p className="text-sm font-semibold text-amber-900">
                        UPI ID not configured
                      </p>
                      <p className="mt-1 text-xs leading-5 text-amber-800">
                        Configure your UPI ID in Settings to display a live payment QR. You can still confirm payment manually if the customer paid via your counter QR standee.
                      </p>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* CASH TAB */}
          {paymentMethod === 'cash' && (
            <div className="mt-4 space-y-4" role="tabpanel" aria-label="Cash payment">
              <div>
                <label
                  htmlFor="cash-received-input"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Cash Received (₹)
                </label>
                <div className="mt-1.5 flex h-12 items-center overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                  <span className="border-r border-slate-200 bg-slate-50 px-3.5 font-mono text-sm font-bold text-slate-600">
                    ₹
                  </span>
                  <input
                    id="cash-received-input"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="1"
                    value={cashReceivedInput}
                    onChange={(e) => setCashReceivedInput(e.target.value)}
                    placeholder={summary.grandTotal.toFixed(2)}
                    className="h-full w-full px-3.5 font-mono text-lg font-bold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                  />
                </div>

                {/* 1-Tap Quick Tender Chips */}
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setCashReceivedInput(summary.grandTotal.toFixed(2))}
                    className="h-11 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap"
                  >
                    Exact ({formatINR(summary.grandTotal)})
                  </button>
                  {QUICK_CASH_DENOMINATIONS.map((denom) => (
                    <button
                      key={denom}
                      type="button"
                      onClick={() => setCashReceivedInput(String(denom))}
                      className="h-11 rounded-lg border border-slate-200 bg-white px-3 font-mono text-xs font-semibold text-slate-700 tabular-nums transition-colors hover:bg-slate-50 whitespace-nowrap"
                    >
                      ₹{denom}
                    </button>
                  ))}
                </div>
              </div>

              {/* Change / Shortfall Feedback */}
              {cashEvaluation.status === 'empty' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  Enter cash tendered by the customer or tap a quick denomination chip above.
                </div>
              )}

              {cashEvaluation.status === 'shortfall' && (
                <div
                  data-testid="cash-shortfall-banner"
                  className="flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-rose-800"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <AlertTriangle aria-hidden="true" className="h-4 w-4 text-rose-600" />
                    <span>Shortfall</span>
                  </div>
                  <span className="font-mono text-base font-bold tabular-nums">
                    {formatINR(cashEvaluation.shortfallAmount)}
                  </span>
                </div>
              )}

              {(cashEvaluation.status === 'exact' || cashEvaluation.status === 'change') && (
                <div
                  data-testid="cash-change-banner"
                  className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-emerald-900"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <CheckCircle2 aria-hidden="true" className="h-4 w-4 text-emerald-600" />
                    <span>
                      {cashEvaluation.status === 'exact'
                        ? 'Exact Cash Received'
                        : 'Change to Return'}
                    </span>
                  </div>
                  <span className="font-mono text-lg font-bold tabular-nums">
                    {formatINR(cashEvaluation.changeAmount)}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* CARD TAB */}
          {paymentMethod === 'card' && (
            <div className="mt-4" role="tabpanel" aria-label="Card payment">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                    <CreditCard aria-hidden="true" className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900">
                      POS Card Terminal Payment
                    </p>
                    <p className="mt-1 text-xs leading-5 text-slate-600">
                      Swipe, dip, or tap the customer&apos;s Debit or Credit card for{' '}
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        {formatINR(summary.grandTotal)}
                      </span>{' '}
                      on your EDC machine. Once approved on the terminal, confirm below to generate the bill.
                    </p>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-slate-200 pt-3 text-xs">
                  <span className="text-slate-500">Reference Invoice</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {invoiceIdPreview}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* KHATA / UDHAAR TAB */}
          {paymentMethod === 'khata' && (
            <div
              className="mt-4 space-y-4"
              role="tabpanel"
              aria-label="Khata or Udhaar payment"
              data-testid="khata-checkout-panel"
            >
              {/* Walk-in Guest Inline Customer Conversion */}
              {session.isGuest && (
                <div
                  data-testid="khata-guest-conversion"
                  className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 space-y-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle
                      aria-hidden="true"
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                    />
                    <p className="text-xs font-semibold leading-5 text-amber-950">
                      Enter a 10-digit customer mobile number to put this bill on Khata without losing the cart.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="khata-guest-mobile-input"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Customer Mobile *
                      </label>
                      <div className="mt-1 flex">
                        <span className="inline-flex h-11 items-center rounded-l-lg border border-r-0 border-slate-300 bg-slate-50 px-2.5 font-mono text-xs font-semibold text-slate-600">
                          <Phone aria-hidden="true" className="mr-1 h-3 w-3 text-slate-400" />
                          +91
                        </span>
                        <input
                          id="khata-guest-mobile-input"
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          value={khataGuestMobile}
                          onChange={(e) =>
                            setKhataGuestMobile(normalizeIndianMobile(e.target.value))
                          }
                          placeholder="9876543210"
                          className="h-11 w-full rounded-r-lg border border-slate-300 bg-white px-3 font-mono text-sm font-semibold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="khata-guest-name-input"
                        className="block text-[11px] font-semibold text-slate-700"
                      >
                        Customer Name (Optional)
                      </label>
                      <input
                        id="khata-guest-name-input"
                        type="text"
                        value={khataGuestName}
                        onChange={(e) => setKhataGuestName(e.target.value)}
                        placeholder="e.g. Ramesh Sharma"
                        className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Registered (or Converted) Khata Customer Controls */}
              {hasValidKhataMobile && (
                <>
                  {/* Current Pending Khata Banner */}
                  <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3">
                    <div>
                      <p className="text-xs font-semibold text-amber-900">
                        Current Pending Khata
                      </p>
                      <p className="mt-0.5 font-mono text-[11px] text-amber-800 tabular-nums">
                        {formatIndianMobileDisplay(effectiveKhataMobile)}
                        {(khataCustomerRecord?.name || session.name || khataGuestName)
                          ? ` · ${khataCustomerRecord?.name || khataGuestName.trim() || session.name}`
                          : ''}
                      </p>
                    </div>
                    <span
                      data-testid="checkout-current-khata-due"
                      className="font-mono text-lg font-bold text-amber-900 tabular-nums"
                    >
                      {formatINR(currentPendingKhata)}
                    </span>
                  </div>

                  {/* Amount Paid Now + Quick Split Chips */}
                  <div>
                    <label
                      htmlFor="khata-paid-now-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Amount Paid Now (₹)
                    </label>
                    <div className="mt-1.5 flex h-12 items-center overflow-hidden rounded-lg border border-slate-300 bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-500/20">
                      <span className="border-r border-slate-200 bg-slate-50 px-3.5 font-mono text-sm font-bold text-slate-600">
                        ₹
                      </span>
                      <input
                        id="khata-paid-now-input"
                        data-testid="khata-paid-now-input"
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="1"
                        value={khataPaidNowInput}
                        onChange={(e) => setKhataPaidNowInput(e.target.value)}
                        placeholder="0.00"
                        className="h-full w-full px-3.5 font-mono text-lg font-bold text-slate-900 tabular-nums placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>

                    <div className="mt-2 flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid="khata-chip-full-udhaar"
                        onClick={() => setKhataPaidNowInput('0')}
                        className={`h-11 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap ${
                          khataEvaluation.paidNow === 0
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        Full Udhaar (₹0 now)
                      </button>
                      {halfAmount > 0 && halfAmount < summary.grandTotal && (
                        <button
                          type="button"
                          data-testid="khata-chip-half-now"
                          onClick={() => setKhataPaidNowInput(halfAmount.toFixed(2))}
                          className={`h-11 rounded-lg border px-3 font-mono text-xs font-semibold tabular-nums transition-colors whitespace-nowrap ${
                            Math.abs(khataEvaluation.paidNow - halfAmount) < 0.01
                              ? 'border-indigo-300 bg-indigo-50 text-indigo-800'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          Half Now ({formatINR(halfAmount)})
                        </button>
                      )}
                    </div>

                    {khataEvaluation.error && (
                      <p
                        role="alert"
                        className="mt-1.5 text-xs font-medium text-rose-600"
                      >
                        {khataEvaluation.error}
                      </p>
                    )}
                  </div>

                  {/* Paid-Now Method (only needed when paying partial amount now) */}
                  {khataEvaluation.paidNow > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-slate-700">
                        Paid-Now Method
                      </p>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        {PAID_NOW_METHODS.map(({ id, label, Icon }) => {
                          const selected = khataPaidNowMethod === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              data-testid={`khata-paid-method-${id}`}
                              onClick={() => setKhataPaidNowMethod(id)}
                              className={`flex h-11 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                                selected
                                  ? 'border-indigo-500 bg-indigo-50 text-indigo-700'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                              <span>{label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Optional Note */}
                  <div>
                    <label
                      htmlFor="khata-note-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Note <span className="font-normal text-slate-400">(Optional)</span>
                    </label>
                    <input
                      id="khata-note-input"
                      type="text"
                      maxLength={100}
                      value={khataNote}
                      onChange={(e) => setKhataNote(e.target.value)}
                      placeholder="e.g. Monthly groceries — pay on 1st"
                      className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                    />
                  </div>

                  {/* Live 3-Metric Khata Summary Box */}
                  <div
                    data-testid="khata-live-summary"
                    className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Paid Now</span>
                      <span className="font-mono font-bold text-emerald-700 tabular-nums">
                        {formatINR(khataEvaluation.paidNow)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-600">Added to Khata</span>
                      <span className="font-mono font-bold text-rose-600 tabular-nums">
                        +{formatINR(khataEvaluation.addedToKhata)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-t border-slate-200 pt-2">
                      <span className="font-semibold text-slate-900">New Total Khata Due</span>
                      <span
                        data-testid="khata-new-total-due"
                        className="font-mono text-base font-bold text-amber-800 tabular-nums"
                      >
                        {formatINR(khataEvaluation.newTotalDue)}
                      </span>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer Confirm Action */}
        <div className="border-t border-slate-200 bg-white px-5 py-4">
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <button
              type="button"
              onClick={onClose}
              disabled={isFinalizing}
              className="order-2 h-11 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 sm:order-1"
            >
              Back to Cart
            </button>

            <button
              type="button"
              data-testid="confirm-payment-btn"
              onClick={handleConfirmClick}
              disabled={!canConfirm}
              className={`order-1 inline-flex h-12 flex-1 items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:bg-slate-300 sm:order-2 ${
                paymentMethod === 'khata'
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-emerald-600 hover:bg-emerald-700'
              }`}
            >
              {isFinalizing ? (
                <>
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                  <span>Generating Bill...</span>
                </>
              ) : paymentMethod === 'khata' ? (
                <>
                  <BookUser aria-hidden="true" className="h-4 w-4" />
                  <span>Confirm Khata &amp; Generate Bill</span>
                </>
              ) : (
                <>
                  <ShieldCheck aria-hidden="true" className="h-4 w-4" />
                  <span>Confirm Payment &amp; Generate Bill</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
