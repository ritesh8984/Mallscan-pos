import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileUp,
  Info,
  Loader2,
  MessageCircle,
  MessageSquare,
  Phone,
  Printer,
  RotateCcw,
  Send,
  Tag,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  CartSummary,
  DeliveryDispatchResult,
  Invoice,
  ShopSettings,
} from '../types/pos';
import {
  formatINR,
  isValidIndianMobile,
  normalizeIndianMobile,
} from '../services/barcodeUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import {
  formatDeliveryModeLabel,
  formatIstDateTime,
  formatPaymentMethodLabel,
} from '../services/checkoutUtils';
import {
  formatBillForMessaging,
  formatShortGreetingCaption,
} from '../services/billFormatter';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  dispatchBillToCustomer,
  isLocalOrPreviewHost,
  openExternalUrlSafely,
  prepareInvoicePdfDelivery,
} from '../services/deliveryRouter';
import {
  downloadInvoicePdf,
  generateInvoicePdfAsset,
} from '../services/pdfReceiptService';
import { storageRepo } from '../services/storageRepo';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from './ToastProvider';

interface ReceiptPreviewModalProps {
  invoice: Invoice | null;
  summary: CartSummary | null;
  settings: ShopSettings;
  mode?: 'checkout' | 'history';
  onInvoiceUpdated?: (invoice: Invoice) => void;
  onOpenReturnRefund?: (invoice: Invoice) => void;
  onDoneNextCustomer: () => void;
}

export function ReceiptPreviewModal({
  invoice,
  summary,
  settings,
  mode = 'checkout',
  onInvoiceUpdated,
  onOpenReturnRefund,
  onDoneNextCustomer,
}: ReceiptPreviewModalProps) {
  const { showToast } = useToast();
  const isOnline = useOnlineStatus();
  const [activeInvoice, setActiveInvoice] = useState<Invoice | null>(invoice);
  const [downloadingPdf, setDownloadingPdf] = useState<boolean>(false);
  const [sharingPdf, setSharingPdf] = useState<boolean>(false);
  const [dispatching, setDispatching] = useState<boolean>(false);
  const [dispatchResult, setDispatchResult] = useState<DeliveryDispatchResult | null>(null);
  const [hostedPdfUrl, setHostedPdfUrl] = useState<string | undefined>(undefined);
  const [copiedBill, setCopiedBill] = useState<boolean>(false);
  const [guestMobileInput, setGuestMobileInput] = useState<string>('');
  const [guestMobileError, setGuestMobileError] = useState<string | null>(null);

  const activeInvoiceIdRef = useRef<string | null>(invoice?.invoiceId ?? null);
  const autoDispatchedRef = useRef<string | null>(null);
  const prewarmedPdfIdRef = useRef<string | null>(null);
  const onInvoiceUpdatedRef = useRef(onInvoiceUpdated);
  onInvoiceUpdatedRef.current = onInvoiceUpdated;

  const showPreviewPublishTip = useMemo(() => isLocalOrPreviewHost(), []);

  // Sync local invoice state; only reset delivery state when switching to a different invoice
  useEffect(() => {
    setActiveInvoice(invoice);
    const nextInvoiceId = invoice?.invoiceId ?? null;
    if (nextInvoiceId !== activeInvoiceIdRef.current) {
      activeInvoiceIdRef.current = nextInvoiceId;
      setDispatchResult(null);
      setHostedPdfUrl(undefined);
      setCopiedBill(false);
      setGuestMobileInput('');
      setGuestMobileError(null);
    }
    if (!invoice) {
      autoDispatchedRef.current = null;
      prewarmedPdfIdRef.current = null;
    }
  }, [invoice]);

  // Clean up printing class if modal unmounts unexpectedly during print
  useEffect(() => {
    return () => {
      document.body.classList.remove('printing-receipt');
    };
  }, []);

  const executeDispatch = useCallback(
    async (targetInvoice: Invoice, forceMode?: ShopSettings['deliveryMode']) => {
      setDispatching(true);
      try {
        const result = await dispatchBillToCustomer(
          targetInvoice,
          settings,
          storageRepo,
          {
            ...(forceMode ? { forceMode } : {}),
            ...(summary ? { summary } : {}),
            ...(hostedPdfUrl ? { pdfUrl: hostedPdfUrl } : {}),
            ...(isOnline ? {} : { autoUploadPdf: false }),
          }
        );
        setDispatchResult(result);
        if (result.pdfUrl) {
          setHostedPdfUrl(result.pdfUrl);
        }

        if (result.updatedInvoice) {
          setActiveInvoice(result.updatedInvoice);
          onInvoiceUpdatedRef.current?.(result.updatedInvoice);
        }

        if (result.status === 'sent') {
          showToast('success', 'Bill & PDF auto-sent', result.message);
        } else if (result.status === 'opened') {
          showToast('success', 'Bill ready to send', result.message);
        } else if (result.status === 'failed') {
          showToast('warning', 'Webhook failed — fallback ready', result.message);
        } else if (result.popupBlocked) {
          showToast('info', 'Tap button to send bill', result.message);
        }
      } catch (error) {
        showToast(
          'error',
          'Delivery failed',
          error instanceof Error ? error.message : 'Unable to send bill right now.'
        );
      } finally {
        setDispatching(false);
      }
    },
    [hostedPdfUrl, isOnline, settings, showToast, summary]
  );

  // Automatic dispatch ONCE on fresh checkout when online, enabled & customer mobile is locked
  useEffect(() => {
    if (!invoice || mode !== 'checkout') {
      return;
    }
    if (!isOnline) {
      return;
    }
    if (!settings.autoSendOnCheckout) {
      return;
    }
    if (!isValidIndianMobile(invoice.customerMobile)) {
      return;
    }
    if (autoDispatchedRef.current === invoice.invoiceId) {
      return;
    }

    autoDispatchedRef.current = invoice.invoiceId;
    prewarmedPdfIdRef.current = invoice.invoiceId;
    void executeDispatch(invoice);
  }, [executeDispatch, invoice, isOnline, mode, settings.autoSendOnCheckout]);

  // Pre-warm hosted PDF URL when online & viewing from history, guest checkout, or when autoSend is off
  useEffect(() => {
    if (!invoice || !summary || !isOnline) {
      return;
    }
    if (prewarmedPdfIdRef.current === invoice.invoiceId) {
      return;
    }
    const willAutoDispatch =
      mode === 'checkout' &&
      settings.autoSendOnCheckout &&
      isValidIndianMobile(invoice.customerMobile);
    if (willAutoDispatch) {
      return;
    }

    prewarmedPdfIdRef.current = invoice.invoiceId;
    let cancelled = false;

    void prepareInvoicePdfDelivery(invoice, settings, { summary })
      .then(({ pdfUrl }) => {
        if (!cancelled && pdfUrl) {
          setHostedPdfUrl(pdfUrl);
        }
      })
      .catch(() => {
        // Graceful fallback to text-only bill if upload is unreachable
      });

    return () => {
      cancelled = true;
    };
  }, [invoice, isOnline, mode, settings, summary]);

  const formattedBillText = useMemo(() => {
    if (!activeInvoice) return '';
    return formatBillForMessaging(activeInvoice, settings, { pdfUrl: hostedPdfUrl });
  }, [activeInvoice, hostedPdfUrl, settings]);

  const hasValidMobile = Boolean(
    activeInvoice && isValidIndianMobile(activeInvoice.customerMobile)
  );

  const directWhatsAppUrl = useMemo(() => {
    if (!activeInvoice || !hasValidMobile) return '';
    try {
      return buildWhatsAppUrl(activeInvoice.customerMobile, formattedBillText);
    } catch {
      return '';
    }
  }, [activeInvoice, formattedBillText, hasValidMobile]);

  const directSmsUrl = useMemo(() => {
    if (!activeInvoice || !hasValidMobile) return '';
    try {
      return buildSmsUrl(activeInvoice.customerMobile, formattedBillText);
    } catch {
      return '';
    }
  }, [activeInvoice, formattedBillText, hasValidMobile]);

  if (!activeInvoice || !summary) {
    return null;
  }

  const handleDownloadPdf = () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      downloadInvoicePdf(activeInvoice, settings, summary);
      showToast(
        'success',
        'Receipt PDF downloaded',
        `Saved ${activeInvoice.invoiceId}.pdf (80mm thermal format).`
      );
    } catch (error) {
      showToast(
        'error',
        'PDF download failed',
        error instanceof Error
          ? error.message
          : 'Could not generate receipt PDF. Try Print Receipt instead.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrintReceipt = () => {
    const cleanup = () => {
      document.body.classList.remove('printing-receipt');
      window.removeEventListener('afterprint', cleanup);
    };

    try {
      document.body.classList.add('printing-receipt');
      window.addEventListener('afterprint', cleanup);
      window.print();
      window.setTimeout(cleanup, 1500);
    } catch {
      cleanup();
      showToast('error', 'Print unavailable', 'Use Download PDF to save this receipt.');
    }
  };

  const handleCopyBillText = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(formattedBillText);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = formattedBillText;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedBill(true);
      showToast(
        'success',
        'Greeting & bill text copied',
        hostedPdfUrl
          ? 'Includes personalized greeting and PDF download link.'
          : 'Paste into WhatsApp, SMS, or email.'
      );
      window.setTimeout(() => setCopiedBill(false), 2000);
    } catch {
      showToast('error', 'Copy failed', 'Your browser blocked clipboard access.');
    }
  };

  const handleSharePdfWithGreeting = async () => {
    if (sharingPdf) return;
    setSharingPdf(true);
    try {
      const asset = generateInvoicePdfAsset(activeInvoice, settings, summary);
      const shortCaption = formatShortGreetingCaption(activeInvoice, settings);

      const supportsNativeFileShare =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [asset.file] });

      if (supportsNativeFileShare) {
        try {
          await navigator.share({
            files: [asset.file],
            title: activeInvoice.invoiceId,
            text: shortCaption,
          });
          const updated = storageRepo.updateInvoiceDeliveryStatus(
            activeInvoice.invoiceId,
            'opened'
          );
          if (updated) {
            setActiveInvoice(updated);
            onInvoiceUpdated?.(updated);
          }
          showToast(
            'success',
            'PDF bill shared',
            `Shared ${asset.filename} with greeting caption.`
          );
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') {
            return;
          }
          throw err;
        }
        return;
      }

      // Desktop fallback: download PDF + open customer's WhatsApp chat pre-filled with greeting
      downloadInvoicePdf(activeInvoice, settings, summary);

      if (hasValidMobile && directWhatsAppUrl) {
        const opened = openExternalUrlSafely(directWhatsAppUrl);
        if (opened) {
          const updated = storageRepo.updateInvoiceDeliveryStatus(
            activeInvoice.invoiceId,
            'opened'
          );
          if (updated) {
            setActiveInvoice(updated);
            onInvoiceUpdated?.(updated);
          }
        }
        showToast(
          'success',
          'PDF downloaded & WhatsApp opened',
          `PDF downloaded — drop ${asset.filename} into the open WhatsApp chat to attach.`
        );
      } else {
        showToast(
          'success',
          'PDF downloaded',
          `Saved ${asset.filename}. Enter a +91 mobile number above to open WhatsApp.`
        );
      }
    } catch (error) {
      showToast(
        'error',
        'Share failed',
        error instanceof Error
          ? error.message
          : 'Unable to share PDF bill. Try Download PDF instead.'
      );
    } finally {
      setSharingPdf(false);
    }
  };

  const handleDirectLinkClicked = (channel: 'whatsapp_instant' | 'sms_instant') => {
    const updated = storageRepo.updateInvoiceDeliveryStatus(
      activeInvoice.invoiceId,
      'opened'
    );
    if (updated) {
      setActiveInvoice(updated);
      onInvoiceUpdated?.(updated);
    }
    setDispatchResult({
      status: 'opened',
      channel,
      pdfUrl: hostedPdfUrl,
      popupBlocked: false,
      formattedBill: formattedBillText,
      message:
        channel === 'sms_instant'
          ? hostedPdfUrl
            ? 'SMS composer opened with greeting & PDF bill link.'
            : 'SMS composer opened with itemized receipt.'
          : hostedPdfUrl
            ? 'WhatsApp opened with personalized greeting & PDF bill link.'
            : 'WhatsApp opened with pre-filled itemized receipt.',
      updatedInvoice: updated,
    });
  };

  const handleAttachGuestMobileAndSend = async () => {
    const digits = normalizeIndianMobile(guestMobileInput);
    if (!isValidIndianMobile(digits)) {
      setGuestMobileError('Enter a valid 10-digit Indian mobile (starts with 6–9).');
      return;
    }
    setGuestMobileError(null);

    try {
      const updatedInvoice: Invoice = {
        ...activeInvoice,
        customerMobile: digits,
      };
      storageRepo.saveInvoice(updatedInvoice);
      setActiveInvoice(updatedInvoice);
      onInvoiceUpdated?.(updatedInvoice);
      setGuestMobileInput('');
      await executeDispatch(updatedInvoice);
    } catch {
      showToast('error', 'Could not save mobile number', 'Please try again.');
    }
  };

  const deliveryLabel = formatDeliveryModeLabel(settings.deliveryMode);

  const statusBadge = (() => {
    if (dispatching) {
      return {
        label: 'Sending...',
        className: 'border-indigo-200 bg-indigo-50 text-indigo-700',
      };
    }
    if (dispatchResult?.popupBlocked) {
      return {
        label: 'Popup Blocked — Tap to Send',
        className: 'border-amber-200 bg-amber-50 text-amber-800',
      };
    }
    if (activeInvoice.deliveryStatus === 'sent') {
      return {
        label: 'Auto-Sent',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      };
    }
    if (activeInvoice.deliveryStatus === 'opened') {
      const isSms =
        dispatchResult?.channel === 'sms_instant' ||
        activeInvoice.deliveryMode === 'sms_instant';
      return {
        label: isSms ? 'SMS Opened' : 'WhatsApp Opened',
        className: 'border-indigo-200 bg-indigo-50 text-indigo-700',
      };
    }
    if (activeInvoice.deliveryStatus === 'failed') {
      return {
        label: 'Webhook Failed — Fallback Ready',
        className: 'border-rose-200 bg-rose-50 text-rose-700',
      };
    }
    return {
      label: hasValidMobile ? 'Ready to Send' : 'Walk-in Guest',
      className: 'border-slate-200 bg-slate-100 text-slate-700',
    };
  })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 sm:p-4 print:static print:block print:bg-white print:p-0"
    >
      <div className="flex max-h-[95vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        {/* Modal Header (Hidden on print) */}
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-emerald-50/70 px-5 py-3.5 print:hidden">
          <div className="flex min-w-0 items-center gap-2.5">
            <CheckCircle2 aria-hidden="true" className="h-5 w-5 shrink-0 text-emerald-600" />
            <div className="min-w-0">
              <h2
                id="receipt-modal-title"
                className="truncate text-base font-bold text-slate-900"
              >
                {mode === 'history' ? 'Saved Tax Receipt' : 'Bill Generated'}
              </h2>
              <p className="font-mono text-xs text-emerald-800 tabular-nums">
                {activeInvoice.invoiceId} ·{' '}
                {typeof activeInvoice.creditDue === 'number' && activeInvoice.creditDue > 0
                  ? `Khata Due ${formatINR(activeInvoice.creditDue)}`
                  : `${formatPaymentMethodLabel(activeInvoice.paymentMethod)} Paid`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <span className="font-mono text-lg font-bold text-emerald-800 tabular-nums">
              {formatINR(activeInvoice.grandTotal)}
            </span>
            {mode === 'history' && (
              <button
                type="button"
                onClick={onDoneNextCustomer}
                aria-label="Close receipt preview"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Thermal Receipt Preview Body */}
        <div className="flex-1 overflow-y-auto bg-slate-100 px-4 py-5 sm:px-6 print:overflow-visible print:bg-white print:p-0">
          <article
            id="printable-thermal-receipt"
            data-testid="thermal-receipt-sheet"
            aria-label={`Thermal receipt ${activeInvoice.invoiceId}`}
            className="mx-auto w-full max-w-[340px] rounded-lg border border-slate-200 bg-white px-5 py-5 font-mono text-xs text-slate-900 shadow-xs tabular-nums print:max-w-none print:rounded-none print:border-0 print:shadow-none"
          >
            {/* Shop Identity */}
            <header className="text-center">
              <p className="text-sm font-bold tracking-tight text-slate-950">
                {settings.shopName}
              </p>
              {settings.address.trim() && (
                <p className="mt-1 text-[11px] leading-4 text-slate-600">
                  {settings.address}
                </p>
              )}
              {settings.phone.trim() && (
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Ph: +91 {settings.phone}
                </p>
              )}
              {summary.gstEnabled && settings.gstin.trim() && (
                <p className="mt-0.5 text-[11px] font-semibold text-slate-800">
                  GSTIN: {settings.gstin.toUpperCase()}
                </p>
              )}
            </header>

            <div className="my-3 border-t border-dashed border-slate-300" />

            {/* Invoice Title & Metadata */}
            <p className="text-center text-[11px] font-bold tracking-wider text-slate-800">
              {summary.gstEnabled ? 'TAX INVOICE' : 'RETAIL BILL / RECEIPT'}
            </p>

            <dl className="mt-2 space-y-1 text-[11px]">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Bill No:</dt>
                <dd className="font-bold text-slate-900" data-testid="receipt-invoice-id">
                  {activeInvoice.invoiceId}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Date:</dt>
                <dd className="text-right text-slate-800">
                  {formatIstDateTime(activeInvoice.timestamp)}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Customer:</dt>
                <dd className="text-right font-semibold text-slate-900">
                  {activeInvoice.customerMobile
                    ? formatIndianMobileDisplay(activeInvoice.customerMobile)
                    : 'Walk-in Guest'}
                </dd>
              </div>
              {activeInvoice.customerName &&
                activeInvoice.customerName.trim().toLowerCase() !== 'walk-in guest' && (
                  <div className="flex justify-between gap-2">
                    <dt className="text-slate-500">Name:</dt>
                    <dd className="truncate text-right text-slate-800">
                      {activeInvoice.customerName}
                    </dd>
                  </div>
                )}
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Payment:</dt>
                <dd className="font-bold text-slate-900">
                  {formatPaymentMethodLabel(activeInvoice.paymentMethod).toUpperCase()}
                </dd>
              </div>
            </dl>

            <div className="my-3 border-t border-dashed border-slate-300" />

            {/* Itemized Table */}
            <div className="flex justify-between text-[10px] font-bold text-slate-500">
              <span>ITEM / QTY × RATE</span>
              <span>AMOUNT</span>
            </div>

            <div className="mt-2 space-y-2.5 border-t border-dashed border-slate-200 pt-2">
              {activeInvoice.items.map((item) => (
                <div key={item.barcode} className="space-y-0.5">
                  <p className="font-semibold text-slate-900">
                    {item.name}
                    {item.packSize ? ` (${item.packSize})` : ''}
                  </p>
                  <div className="flex items-baseline justify-between gap-2 text-[11px]">
                    <span className="text-slate-600">
                      {item.quantity} × {formatINR(item.unitPrice)}
                      {summary.gstEnabled ? ` · ${item.gstRate}%` : ''}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {formatINR(item.lineTotal)}
                    </span>
                  </div>
                  {item.discountAmount > 0 && (
                    <p className="text-[10px] text-emerald-700">
                      Item Disc: −{formatINR(item.discountAmount)}
                    </p>
                  )}
                </div>
              ))}
            </div>

            <div className="my-3 border-t border-dashed border-slate-300" />

            {/* Totals Block */}
            <div className="space-y-1 text-[11px]">
              <div className="flex justify-between text-slate-600">
                <span>
                  Subtotal ({summary.totalUnits}{' '}
                  {summary.totalUnits === 1 ? 'unit' : 'units'})
                </span>
                <span className="font-semibold text-slate-900">
                  {formatINR(summary.subtotal)}
                </span>
              </div>

              {summary.discountTotal > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>Total Discount</span>
                  <span className="font-semibold">
                    −{formatINR(summary.discountTotal)}
                  </span>
                </div>
              )}

              {summary.gstEnabled ? (
                <div className="flex justify-between text-slate-600">
                  <span>Included GST</span>
                  <span className="font-semibold text-slate-900">
                    {formatINR(summary.taxTotal)}
                  </span>
                </div>
              ) : (
                <p className="text-[10px] text-slate-500">
                  GST Off — Simple Retail Bill
                </p>
              )}
            </div>

            <div className="my-2.5 border-t border-dashed border-slate-300" />

            <div className="flex items-baseline justify-between">
              <span className="text-xs font-bold text-slate-900">GRAND TOTAL</span>
              <span className="text-lg font-bold text-slate-950">
                {formatINR(activeInvoice.grandTotal)}
              </span>
            </div>

            {/* Khata / Udhaar Split Summary */}
            {typeof activeInvoice.creditDue === 'number' && activeInvoice.creditDue > 0 && (
              <div
                data-testid="receipt-khata-breakdown"
                className="mt-2.5 space-y-1 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] print:border-slate-300 print:bg-white"
              >
                <div className="flex justify-between text-slate-700">
                  <span>
                    Paid Now
                    {(activeInvoice.amountPaid ?? 0) > 0 && activeInvoice.paidNowMethod
                      ? ` (${formatPaymentMethodLabel(activeInvoice.paidNowMethod)})`
                      : ''}
                  </span>
                  <span className="font-semibold text-emerald-700">
                    {formatINR(
                      activeInvoice.amountPaid ??
                        Math.max(0, activeInvoice.grandTotal - activeInvoice.creditDue)
                    )}
                  </span>
                </div>
                <div className="flex justify-between font-bold text-amber-900">
                  <span>Added to Khata (Due)</span>
                  <span>{formatINR(activeInvoice.creditDue)}</span>
                </div>
                {typeof activeInvoice.khataBalanceAfter === 'number' && (
                  <div className="flex justify-between border-t border-amber-200/80 pt-1 font-bold text-slate-900">
                    <span>Total Pending Khata</span>
                    <span>{formatINR(activeInvoice.khataBalanceAfter)}</span>
                  </div>
                )}
              </div>
            )}

            {/* GST Slab Breakup (when GST enabled) */}
            {summary.gstEnabled && summary.gstSlabs.length > 0 && (
              <>
                <div className="my-3 border-t border-dashed border-slate-300" />
                <p className="text-[10px] font-bold text-slate-600">
                  GST BREAKUP (CGST + SGST INCL.)
                </p>
                <table className="mt-1.5 w-full text-right text-[10px]">
                  <thead>
                    <tr className="border-b border-dashed border-slate-200 text-slate-500">
                      <th className="pb-1 text-left font-semibold">Slab</th>
                      <th className="pb-1 font-semibold">Taxable</th>
                      <th className="pb-1 font-semibold">CGST</th>
                      <th className="pb-1 font-semibold">SGST</th>
                    </tr>
                  </thead>
                  <tbody className="text-slate-700">
                    {summary.gstSlabs.map((slab) => (
                      <tr key={slab.rate}>
                        <td className="pt-1 text-left font-semibold text-slate-900">
                          {slab.rate}%
                        </td>
                        <td className="pt-1">{formatINR(slab.taxableValue)}</td>
                        <td className="pt-1">{formatINR(slab.cgst)}</td>
                        <td className="pt-1">{formatINR(slab.sgst)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            )}

            {/* Savings Callout */}
            {summary.totalSavings > 0 && (
              <div
                data-testid="receipt-savings-callout"
                className="mt-3 flex items-center justify-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-emerald-800 print:border-slate-300 print:bg-white print:text-slate-900"
              >
                <Tag aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600 print:hidden" />
                <span>You Saved {formatINR(summary.totalSavings)}</span>
              </div>
            )}

            {/* Returns / Refunds Summary (if any) */}
            {activeInvoice.returns && activeInvoice.returns.length > 0 && (
              <div className="mt-3 rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-[10px] text-rose-900 print:border-slate-300 print:bg-white print:text-slate-900">
                <div className="flex items-center justify-between font-bold">
                  <span>
                    {activeInvoice.returnStatus === 'full' ? 'FULL REFUND' : 'PARTIAL RETURN'}
                  </span>
                  <span>−{formatINR(activeInvoice.refundedTotal ?? 0)}</span>
                </div>
                <div className="mt-1 space-y-0.5 text-[10px] text-rose-800">
                  {activeInvoice.returns.map((rec) => (
                    <div key={rec.returnId} className="flex justify-between gap-2">
                      <span className="truncate">{rec.returnId}</span>
                      <span>
                        −{formatINR(rec.totalRefund)} ({formatPaymentMethodLabel(rec.refundMethod)})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="my-3 border-t border-dashed border-slate-300" />

            <footer className="text-center">
              <p className="text-[11px] font-semibold text-slate-800">
                Thank you for shopping with us!
              </p>
              <p className="mt-0.5 text-[10px] text-slate-500">
                Computer generated receipt · MallScan POS
              </p>
            </footer>
          </article>
        </div>

        {/* Phase 5.1 Automated Bill Delivery Panel (Greeting + Hosted PDF Link + File Share) */}
        <div className="space-y-3 border-t border-slate-200 bg-white px-5 py-4 print:hidden">
          <div
            data-testid="receipt-delivery-panel"
            className="rounded-xl border border-slate-200 bg-slate-50 p-3.5"
          >
            {/* Status Header Row */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                  {hasValidMobile
                    ? formatIndianMobileDisplay(activeInvoice.customerMobile)
                    : 'Walk-in Guest'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Channel:{' '}
                  <span className="font-semibold text-indigo-700">{deliveryLabel}</span>
                  {hostedPdfUrl && (
                    <span className="ml-1.5 font-medium text-emerald-700">
                      · PDF Link Attached
                    </span>
                  )}
                </p>
              </div>

              <span
                data-testid="delivery-status-badge"
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold ${statusBadge.className}`}
              >
                {dispatching && (
                  <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin" />
                )}
                {!dispatching && activeInvoice.deliveryStatus === 'failed' && (
                  <AlertTriangle aria-hidden="true" className="h-3 w-3" />
                )}
                <span>{statusBadge.label}</span>
              </span>
            </div>

            {dispatchResult?.message && (
              <p className="mt-2 text-xs text-slate-600">{dispatchResult.message}</p>
            )}

            {!isOnline && (
              <div
                data-testid="receipt-offline-note"
                className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
              >
                <WifiOff aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  Offline — <strong>Download PDF</strong> and <strong>Print</strong> work 100% locally. Copy Bill Text or send via WhatsApp once signal returns.
                </span>
              </div>
            )}

            {/* Walk-in Guest Inline Mobile Capture */}
            {!hasValidMobile ? (
              <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                <label
                  htmlFor="guest-receipt-mobile"
                  className="block text-xs font-medium text-slate-700"
                >
                  Enter customer +91 mobile to send personalized greeting &amp; PDF bill
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center gap-1 font-mono text-xs font-semibold text-slate-500">
                      <Phone aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                      +91
                    </span>
                    <input
                      id="guest-receipt-mobile"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={guestMobileInput}
                      onChange={(e) => {
                        setGuestMobileInput(normalizeIndianMobile(e.target.value));
                        setGuestMobileError(null);
                      }}
                      placeholder="9876543210"
                      className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-14 pr-3 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={dispatching}
                    onClick={() => void handleAttachGuestMobileAndSend()}
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Attach &amp; Send</span>
                  </button>
                </div>
                {guestMobileError && (
                  <p className="text-xs font-medium text-rose-600">{guestMobileError}</p>
                )}
              </div>
            ) : (
              /* Delivery Action Controls for Locked Mobile */
              <div className="mt-3 space-y-2 border-t border-slate-200 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Primary Send / Fallback CTA */}
                  {settings.deliveryMode === 'webhook_api' ? (
                    <>
                      <button
                        type="button"
                        disabled={dispatching}
                        onClick={() => void executeDispatch(activeInvoice, 'webhook_api')}
                        className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Send aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>
                          {activeInvoice.deliveryStatus === 'sent'
                            ? 'Resend Webhook'
                            : 'Send via Webhook'}
                        </span>
                      </button>

                      {activeInvoice.deliveryStatus === 'failed' && directWhatsAppUrl && (
                        <a
                          href={directWhatsAppUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={() => handleDirectLinkClicked('whatsapp_instant')}
                          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
                        >
                          <MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />
                          <span>WhatsApp Fallback</span>
                        </a>
                      )}

                      {activeInvoice.deliveryStatus === 'failed' && directSmsUrl && (
                        <a
                          href={directSmsUrl}
                          onClick={() => handleDirectLinkClicked('sms_instant')}
                          className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap"
                        >
                          <MessageSquare
                            aria-hidden="true"
                            className="h-3.5 w-3.5 text-indigo-600"
                          />
                          <span>SMS Fallback</span>
                        </a>
                      )}
                    </>
                  ) : settings.deliveryMode === 'sms_instant' ? (
                    <a
                      href={directSmsUrl}
                      onClick={() => handleDirectLinkClicked('sms_instant')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <MessageSquare aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>
                        {activeInvoice.deliveryStatus === 'opened'
                          ? 'Resend via SMS'
                          : 'Send via SMS'}
                      </span>
                    </a>
                  ) : (
                    <a
                      href={directWhatsAppUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => handleDirectLinkClicked('whatsapp_instant')}
                      className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
                    >
                      <MessageCircle aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>
                        {activeInvoice.deliveryStatus === 'opened'
                          ? 'Resend via WhatsApp'
                          : 'Send via WhatsApp'}
                      </span>
                    </a>
                  )}

                  {/* Native PDF File Share / Desktop Download + WhatsApp Drop */}
                  <button
                    type="button"
                    data-testid="share-pdf-greeting-btn"
                    disabled={sharingPdf}
                    onClick={() => void handleSharePdfWithGreeting()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 disabled:opacity-50 whitespace-nowrap"
                  >
                    {sharingPdf ? (
                      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <FileUp aria-hidden="true" className="h-3.5 w-3.5" />
                    )}
                    <span>Share PDF + Greeting</span>
                  </button>

                  {/* Copy Greeting + Bill Text */}
                  <button
                    type="button"
                    onClick={() => void handleCopyBillText()}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap"
                  >
                    {copiedBill ? (
                      <Check aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                    ) : (
                      <Copy aria-hidden="true" className="h-3.5 w-3.5 text-slate-500" />
                    )}
                    <span>{copiedBill ? 'Copied' : 'Copy Bill Text'}</span>
                  </button>
                </div>

                {/* Subtle Localhost / Preview Tip for Public PDF Link */}
                {showPreviewPublishTip && hostedPdfUrl && (
                  <p
                    data-testid="publish-pdf-tip"
                    className="flex items-start gap-1.5 text-[11px] leading-4 text-slate-500"
                  >
                    <Info
                      aria-hidden="true"
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400"
                    />
                    <span>
                      Tip: Click Publish so the PDF link inside WhatsApp opens directly on
                      customers&apos; phones.
                    </span>
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Secondary Actions: Download PDF, Print Receipt, and Return/Refund in History mode */}
          <div
            className={`grid gap-2.5 ${
              mode === 'history' && onOpenReturnRefund ? 'grid-cols-3' : 'grid-cols-2'
            }`}
          >
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={downloadingPdf}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap sm:text-sm"
            >
              <Download aria-hidden="true" className="h-4 w-4 text-indigo-600" />
              <span>Download PDF</span>
            </button>

            <button
              type="button"
              onClick={handlePrintReceipt}
              className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap sm:text-sm"
            >
              <Printer aria-hidden="true" className="h-4 w-4 text-slate-600" />
              <span>Print</span>
            </button>

            {mode === 'history' && onOpenReturnRefund && (
              <button
                type="button"
                disabled={activeInvoice.returnStatus === 'full'}
                onClick={() => onOpenReturnRefund(activeInvoice)}
                className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400 whitespace-nowrap sm:text-sm"
              >
                <RotateCcw aria-hidden="true" className="h-4 w-4" />
                <span>
                  {activeInvoice.returnStatus === 'full' ? 'Refunded' : 'Return'}
                </span>
              </button>
            )}
          </div>

          {/* Primary CTA: Done — Next Customer (Checkout) or Close Receipt (History) */}
          <button
            type="button"
            data-testid="done-next-customer-btn"
            onClick={onDoneNextCustomer}
            className={`flex h-12 w-full items-center justify-center gap-2 rounded-lg px-5 text-sm font-semibold text-white transition-colors ${
              mode === 'history'
                ? 'bg-slate-900 hover:bg-slate-800'
                : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {mode === 'history' ? (
              <span>Close Receipt</span>
            ) : (
              <>
                <span>Done — Next Customer</span>
                <ArrowRight aria-hidden="true" className="h-4 w-4" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
