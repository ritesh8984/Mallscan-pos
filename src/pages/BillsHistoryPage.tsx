import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CreditCard,
  Download,
  FileText,
  IndianRupee,
  Loader2,
  Lock,
  Receipt,
  RotateCcw,
  Search,
  Send,
  ShoppingBag,
  TrendingUp,
  X,
} from 'lucide-react';
import type {
  AppRoute,
  DeliveryStatus,
  Invoice,
  PaymentMethod,
  SalesDateRange,
  ShopSettings,
} from '../types/pos';
import { formatINR, isValidIndianMobile } from '../services/barcodeUtils';
import { formatIndianMobileDisplay } from '../services/posScannerLogic';
import {
  formatIstDateTime,
  formatPaymentMethodLabel,
} from '../services/checkoutUtils';
import { reconstructCartSummaryFromInvoice } from '../services/billFormatter';
import { dispatchBillToCustomer } from '../services/deliveryRouter';
import {
  computeSalesKpis,
  downloadSalesCsv,
  filterInvoices,
} from '../services/salesAnalytics';
import { storageRepo } from '../services/storageRepo';
import { ReceiptPreviewModal } from '../components/ReceiptPreviewModal';
import { ReturnRefundModal } from '../components/ReturnRefundModal';
import { useOwnerAuth } from '../components/OwnerAuthContext';
import { useToast } from '../components/ToastProvider';

interface BillsHistoryPageProps {
  invoices: readonly Invoice[];
  settings: ShopSettings;
  onInvoiceUpdated: (invoice: Invoice) => void;
  onReturnCompleted: (invoice: Invoice) => void;
  onNavigate: (route: AppRoute) => void;
}

const DATE_RANGE_OPTIONS: ReadonlyArray<{ id: SalesDateRange; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'all', label: 'All Time' },
];

function getDeliveryBadge(status: DeliveryStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'sent':
      return {
        label: 'Sent',
        className: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      };
    case 'opened':
      return {
        label: 'Opened',
        className: 'border-indigo-200 bg-indigo-50 text-indigo-700',
      };
    case 'failed':
      return {
        label: 'Failed',
        className: 'border-rose-200 bg-rose-50 text-rose-700',
      };
    default:
      return {
        label: 'Pending',
        className: 'border-amber-200 bg-amber-50 text-amber-800',
      };
  }
}

function getPaymentBadgeClass(method: PaymentMethod): string {
  switch (method) {
    case 'upi':
      return 'border-indigo-200 bg-indigo-50 text-indigo-700';
    case 'cash':
      return 'border-emerald-200 bg-emerald-50 text-emerald-700';
    case 'khata':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    default:
      return 'border-slate-200 bg-slate-100 text-slate-700';
  }
}

export function BillsHistoryPage({
  invoices,
  settings,
  onInvoiceUpdated,
  onReturnCompleted,
  onNavigate,
}: BillsHistoryPageProps) {
  const { showToast } = useToast();
  const { shouldMaskRevenue, requireOwnerAccess, openUnlockPrompt } = useOwnerAuth();

  const [dateRange, setDateRange] = useState<SalesDateRange>('today');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [paymentFilter, setPaymentFilter] = useState<PaymentMethod | 'all'>('all');
  const [deliveryFilter, setDeliveryFilter] = useState<DeliveryStatus | 'all'>('all');
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [returnInvoiceId, setReturnInvoiceId] = useState<string | null>(null);
  const [resendingId, setResendingId] = useState<string | null>(null);

  const rangeInvoices = useMemo(
    () =>
      filterInvoices(invoices, {
        dateRange,
        searchQuery: '',
        paymentMethod: 'all',
        deliveryStatus: 'all',
      }),
    [invoices, dateRange]
  );

  const filteredInvoices = useMemo(
    () =>
      filterInvoices(invoices, {
        dateRange,
        searchQuery,
        paymentMethod: paymentFilter,
        deliveryStatus: deliveryFilter,
      }),
    [invoices, dateRange, searchQuery, paymentFilter, deliveryFilter]
  );

  const kpis = useMemo(() => computeSalesKpis(rangeInvoices), [rangeInvoices]);

  const selectedInvoice = useMemo(
    () => invoices.find((inv) => inv.invoiceId === selectedInvoiceId) ?? null,
    [invoices, selectedInvoiceId]
  );

  const returnTargetInvoice = useMemo(
    () => invoices.find((inv) => inv.invoiceId === returnInvoiceId) ?? null,
    [invoices, returnInvoiceId]
  );

  const selectedSummary = useMemo(() => {
    if (!selectedInvoice) return null;
    return reconstructCartSummaryFromInvoice(selectedInvoice, settings.enableGst);
  }, [selectedInvoice, settings.enableGst]);

  const handleOpenReturnModal = (invoice: Invoice) => {
    if (invoice.returnStatus === 'full') return;
    requireOwnerAccess(
      () => {
        setSelectedInvoiceId(null);
        setReturnInvoiceId(invoice.invoiceId);
      },
      'refunds',
      `Enter Owner PIN to process a return/refund for ${invoice.invoiceId}.`
    );
  };

  const handleExportCsv = () => {
    if (filteredInvoices.length === 0) {
      showToast('warning', 'No bills to export', 'Adjust your date range or filters first.');
      return;
    }
    try {
      const filename = downloadSalesCsv(filteredInvoices);
      showToast(
        'success',
        'Sales CSV exported',
        `Downloaded ${filteredInvoices.length} ${
          filteredInvoices.length === 1 ? 'bill' : 'bills'
        } to ${filename}.`
      );
    } catch {
      showToast('error', 'Export failed', 'Unable to generate CSV file.');
    }
  };

  const handleResendBill = async (invoice: Invoice) => {
    if (!isValidIndianMobile(invoice.customerMobile)) {
      setSelectedInvoiceId(invoice.invoiceId);
      showToast(
        'info',
        'Walk-in Guest bill',
        'Add a +91 mobile number inside the receipt to send this bill.'
      );
      return;
    }

    setResendingId(invoice.invoiceId);
    try {
      const summary = reconstructCartSummaryFromInvoice(invoice, settings.enableGst);
      const result = await dispatchBillToCustomer(invoice, settings, storageRepo, {
        summary,
      });
      if (result.updatedInvoice) {
        onInvoiceUpdated(result.updatedInvoice);
      }

      if (result.status === 'sent') {
        showToast('success', `Bill ${invoice.invoiceId} sent`, result.message);
      } else if (result.status === 'opened') {
        showToast('success', `Bill ${invoice.invoiceId} opened`, result.message);
      } else if (result.status === 'failed') {
        setSelectedInvoiceId(invoice.invoiceId);
        showToast('warning', 'Webhook failed — fallback ready', result.message);
      } else if (result.popupBlocked) {
        setSelectedInvoiceId(invoice.invoiceId);
        showToast(
          'info',
          'Popup blocked — tap Send in receipt',
          'Use the direct WhatsApp/SMS button inside the receipt dialog.'
        );
      }
    } catch {
      showToast('error', 'Resend failed', 'Unable to resend this bill right now.');
    } finally {
      setResendingId(null);
    }
  };

  const hasActiveFilters =
    searchQuery.trim().length > 0 ||
    paymentFilter !== 'all' ||
    deliveryFilter !== 'all';

  const resetFilters = () => {
    setSearchQuery('');
    setPaymentFilter('all');
    setDeliveryFilter('all');
  };

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Header & Date Range Selector */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Bills History &amp; Daily Sales
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Track counter revenue, inspect tax receipts, resend bills, and export sales CSV.
          </p>
        </div>

        <div
          role="group"
          aria-label="Sales date range"
          className="inline-flex self-start rounded-xl border border-slate-200 bg-white p-1"
        >
          {DATE_RANGE_OPTIONS.map((option) => {
            const active = dateRange === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                onClick={() => setDateRange(option.id)}
                className={`h-9 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Top 4 Dynamic Sales KPI Cards */}
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Net Revenue */}
        <div
          data-testid="kpi-revenue-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">
              {dateRange === 'today'
                ? "Today's Net Revenue"
                : dateRange === 'last_7_days'
                  ? '7-Day Net Revenue'
                  : 'All-Time Net Revenue'}
            </span>
            {shouldMaskRevenue ? (
              <button
                type="button"
                onClick={() => openUnlockPrompt('Enter Owner PIN to reveal revenue totals.')}
                aria-label="Unlock revenue totals"
                data-testid="unlock-revenue-btn"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-700 transition-colors hover:bg-amber-100"
              >
                <Lock aria-hidden="true" className="h-4 w-4" />
              </button>
            ) : (
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
                <IndianRupee aria-hidden="true" className="h-4 w-4" />
              </span>
            )}
          </div>
          <p
            data-testid="kpi-net-revenue-value"
            className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums"
          >
            {shouldMaskRevenue ? '₹ •••••' : formatINR(kpis.netRevenue)}
          </p>
          {shouldMaskRevenue ? (
            <p className="mt-1 text-xs text-amber-700">Hidden in Staff Mode · Tap lock to view</p>
          ) : kpis.totalRefunds > 0 ? (
            <p
              data-testid="kpi-refunds-sublabel"
              className="mt-1 font-mono text-xs font-medium text-rose-600 tabular-nums"
            >
              Refunds: −{formatINR(kpis.totalRefunds)}
            </p>
          ) : (
            <p className="mt-1 text-xs text-slate-500">IST retail counter net total</p>
          )}
        </div>

        {/* 2. Bills Generated */}
        <div
          data-testid="kpi-bills-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Bills Generated</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
              <ShoppingBag aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {kpis.billCount}
          </p>
          <p className="mt-1 font-mono text-xs text-slate-500 tabular-nums">
            {kpis.totalUnitsSold} {kpis.totalUnitsSold === 1 ? 'unit' : 'units'} sold
          </p>
        </div>

        {/* 3. Avg Bill Value */}
        <div
          data-testid="kpi-avg-bill-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Avg. Bill Value</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <TrendingUp aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
            {shouldMaskRevenue ? '₹ •••••' : formatINR(kpis.avgBillValue)}
          </p>
          <p className="mt-1 text-xs text-slate-500">Average net basket size</p>
        </div>

        {/* 4. Payment Breakdown */}
        <div
          data-testid="kpi-payment-card"
          className="rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Payment Breakdown</span>
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
              <CreditCard aria-hidden="true" className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-1.5 font-mono text-[11px] tabular-nums">
            <span className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-1 font-semibold text-indigo-700">
              UPI {shouldMaskRevenue ? '₹ •••' : formatINR(kpis.paymentBreakdown.upi)}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-1 font-semibold text-emerald-700">
              Cash {shouldMaskRevenue ? '₹ •••' : formatINR(kpis.paymentBreakdown.cash)}
            </span>
            <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-100 px-2 py-1 font-semibold text-slate-700">
              Card {shouldMaskRevenue ? '₹ •••' : formatINR(kpis.paymentBreakdown.card)}
            </span>
          </div>
        </div>
      </div>

      {/* Search, Filters & Export Bar */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="relative flex-1">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            />
            <input
              type="search"
              aria-label="Search bills by mobile, customer name, or invoice ID"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search mobile number, customer name, or invoice ID..."
              className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X aria-hidden="true" className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap sm:items-center">
            <select
              aria-label="Filter by payment method"
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as PaymentMethod | 'all')}
              className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 sm:w-auto"
            >
              <option value="all">All Payments</option>
              <option value="upi">UPI</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
              <option value="khata">Khata / Udhaar</option>
            </select>

            <select
              aria-label="Filter by delivery status"
              value={deliveryFilter}
              onChange={(e) => setDeliveryFilter(e.target.value as DeliveryStatus | 'all')}
              className="h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 sm:w-auto"
            >
              <option value="all">All Delivery</option>
              <option value="sent">Sent</option>
              <option value="opened">Opened</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
            </select>

            <button
              type="button"
              onClick={handleExportCsv}
              className="col-span-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 whitespace-nowrap sm:w-auto"
            >
              <Download aria-hidden="true" className="h-4 w-4 text-indigo-600" />
              <span>Export Sales CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Invoice Archive */}
      <div className="mt-5">
        {filteredInvoices.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
              <Receipt aria-hidden="true" className="h-6 w-6" />
            </div>
            <h2 className="mt-4 text-base font-semibold text-slate-900">
              {invoices.length === 0
                ? 'No bills generated yet'
                : 'No bills match your current filters'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">
              {invoices.length === 0
                ? 'Complete a checkout at the POS Counter to see live revenue analytics, digital receipts, and WhatsApp/SMS delivery history here.'
                : 'Try switching the date range to All Time or clearing your search and payment filters.'}
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {invoices.length === 0 ? (
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
                >
                  <span>Go to POS Counter</span>
                  <ArrowRight aria-hidden="true" className="h-4 w-4" />
                </button>
              ) : (
                <>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      Reset Filters
                    </button>
                  )}
                  {dateRange !== 'all' && (
                    <button
                      type="button"
                      onClick={() => setDateRange('all')}
                      className="inline-flex h-11 items-center rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                      Show All Time
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-500">
                      <th className="px-3 py-3">Invoice ID</th>
                      <th className="px-3 py-3">Date &amp; Time (IST)</th>
                      <th className="px-3 py-3">Customer</th>
                      <th className="px-3 py-3 text-right">Items</th>
                      <th className="px-3 py-3 text-right">Grand Total</th>
                      <th className="px-3 py-3">Payment</th>
                      <th className="px-3 py-3">Delivery</th>
                      <th className="px-3 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredInvoices.map((invoice) => {
                      const units = invoice.items.reduce(
                        (sum, item) => sum + item.quantity,
                        0
                      );
                      const badge = getDeliveryBadge(invoice.deliveryStatus);
                      const isResending = resendingId === invoice.invoiceId;
                      const isFullRefund = invoice.returnStatus === 'full';
                      const isPartialReturn = invoice.returnStatus === 'partial';

                      return (
                        <tr
                          key={invoice.invoiceId}
                          data-testid={`invoice-row-${invoice.invoiceId}`}
                          className="transition-colors hover:bg-slate-50/70"
                        >
                          <td className="px-3 py-3.5 whitespace-nowrap">
                            <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                              {invoice.invoiceId}
                            </p>
                            {isPartialReturn && (
                              <span
                                data-testid={`return-status-${invoice.invoiceId}`}
                                className="mt-1 inline-flex rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800"
                              >
                                Partial Return
                              </span>
                            )}
                            {isFullRefund && (
                              <span
                                data-testid={`return-status-${invoice.invoiceId}`}
                                className="mt-1 inline-flex rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700"
                              >
                                Full Refund
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-3.5 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {formatIstDateTime(invoice.timestamp)}
                          </td>
                          <td className="px-3 py-3.5">
                            <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                              {invoice.customerMobile
                                ? formatIndianMobileDisplay(invoice.customerMobile)
                                : 'Walk-in Guest'}
                            </p>
                            {invoice.customerName &&
                              invoice.customerName.trim().toLowerCase() !== 'walk-in guest' && (
                                <p className="mt-0.5 text-xs text-slate-500">
                                  {invoice.customerName}
                                </p>
                              )}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                            {units} {units === 1 ? 'unit' : 'units'}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <p className="text-sm font-bold text-slate-900">
                              {formatINR(invoice.grandTotal)}
                            </p>
                            {(invoice.refundedTotal ?? 0) > 0 && (
                              <p className="text-[11px] font-medium text-rose-600">
                                −{formatINR(invoice.refundedTotal ?? 0)} ref.
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getPaymentBadgeClass(
                                invoice.paymentMethod
                              )}`}
                            >
                              {formatPaymentMethodLabel(invoice.paymentMethod)}
                            </span>
                            {(invoice.creditDue ?? 0) > 0 && (
                              <p className="mt-1 font-mono text-[11px] font-semibold text-amber-700 tabular-nums">
                                Due: {formatINR(invoice.creditDue ?? 0)}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSelectedInvoiceId(invoice.invoiceId)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50"
                              >
                                <FileText
                                  aria-hidden="true"
                                  className="h-3.5 w-3.5 text-indigo-600"
                                />
                                <span>View / PDF</span>
                              </button>
                              <button
                                type="button"
                                disabled={isFullRefund}
                                data-testid={`return-refund-btn-${invoice.invoiceId}`}
                                onClick={() => handleOpenReturnModal(invoice)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                              >
                                <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                                <span>{isFullRefund ? 'Refunded' : 'Return / Refund'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isResending}
                                onClick={() => void handleResendBill(invoice)}
                                className="inline-flex h-9 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-100 disabled:opacity-50"
                              >
                                {isResending ? (
                                  <Loader2
                                    aria-hidden="true"
                                    className="h-3.5 w-3.5 animate-spin"
                                  />
                                ) : (
                                  <Send aria-hidden="true" className="h-3.5 w-3.5" />
                                )}
                                <span>Resend</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {filteredInvoices.map((invoice) => {
                const units = invoice.items.reduce((sum, item) => sum + item.quantity, 0);
                const badge = getDeliveryBadge(invoice.deliveryStatus);
                const isResending = resendingId === invoice.invoiceId;
                const isFullRefund = invoice.returnStatus === 'full';
                const isPartialReturn = invoice.returnStatus === 'partial';

                return (
                  <article
                    key={invoice.invoiceId}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="font-mono text-xs font-bold text-slate-900 tabular-nums">
                            {invoice.invoiceId}
                          </p>
                          {isPartialReturn && (
                            <span className="inline-flex rounded-md border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Partial Return
                            </span>
                          )}
                          {isFullRefund && (
                            <span className="inline-flex rounded-md border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                              Full Refund
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                          {formatIstDateTime(invoice.timestamp)}
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="text-base font-bold text-slate-900">
                          {formatINR(invoice.grandTotal)}
                        </p>
                        {(invoice.refundedTotal ?? 0) > 0 && (
                          <p className="text-[11px] font-medium text-rose-600">
                            −{formatINR(invoice.refundedTotal ?? 0)} ref.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <div>
                        <p className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {invoice.customerMobile
                            ? formatIndianMobileDisplay(invoice.customerMobile)
                            : 'Walk-in Guest'}
                        </p>
                        {invoice.customerName &&
                          invoice.customerName.trim().toLowerCase() !== 'walk-in guest' && (
                            <p className="text-xs text-slate-500">{invoice.customerName}</p>
                          )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                          {units} {units === 1 ? 'unit' : 'units'}
                        </span>
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${getPaymentBadgeClass(
                            invoice.paymentMethod
                          )}`}
                        >
                          {formatPaymentMethodLabel(invoice.paymentMethod)}
                        </span>
                        <span
                          className={`inline-flex rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedInvoiceId(invoice.invoiceId)}
                        className="inline-flex h-11 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                      >
                        <FileText
                          aria-hidden="true"
                          className="h-3.5 w-3.5 text-indigo-600"
                        />
                        <span>Receipt</span>
                      </button>
                      <button
                        type="button"
                        disabled={isFullRefund}
                        onClick={() => handleOpenReturnModal(invoice)}
                        className="inline-flex h-11 items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400"
                      >
                        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        <span>{isFullRefund ? 'Refunded' : 'Return'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isResending}
                        onClick={() => void handleResendBill(invoice)}
                        className="inline-flex h-11 items-center justify-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                      >
                        {isResending ? (
                          <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Send aria-hidden="true" className="h-3.5 w-3.5" />
                        )}
                        <span>Resend</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Historical Receipt Preview Modal (Read-only mode — never auto-retriggers dispatch) */}
      <ReceiptPreviewModal
        invoice={selectedInvoice}
        summary={selectedSummary}
        settings={settings}
        mode="history"
        onInvoiceUpdated={onInvoiceUpdated}
        onOpenReturnRefund={handleOpenReturnModal}
        onDoneNextCustomer={() => setSelectedInvoiceId(null)}
      />

      {/* Phase 6B Return & Refund Modal */}
      <ReturnRefundModal
        invoice={returnTargetInvoice}
        settings={settings}
        onReturnCompleted={(updated) => onReturnCompleted(updated)}
        onClose={() => setReturnInvoiceId(null)}
      />
    </div>
  );
}
