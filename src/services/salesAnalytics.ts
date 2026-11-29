import type {
  DeliveryStatus,
  Invoice,
  PaymentMethod,
  SalesDateRange,
} from '../types/pos';
import { roundMoney } from './billingEngine';
import { formatIstDateTime } from './checkoutUtils';

export interface SalesFilterOptions {
  dateRange: SalesDateRange;
  searchQuery: string;
  paymentMethod: PaymentMethod | 'all';
  deliveryStatus: DeliveryStatus | 'all';
}

export interface SalesKpiSummary {
  /** Net revenue (grossRevenue - totalRefunds) */
  totalRevenue: number;
  grossRevenue: number;
  totalRefunds: number;
  netRevenue: number;
  refundedBillsCount: number;
  billCount: number;
  totalUnitsSold: number;
  avgBillValue: number;
  paymentBreakdown: {
    upi: number;
    cash: number;
    card: number;
  };
}

/**
 * Formats a Date or ISO timestamp into an IST calendar date string (YYYY-MM-DD).
 */
export function getIstDateKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Checks whether an invoice timestamp falls within Today (IST), Last 7 Days (IST inclusive),
 * or All Time.
 */
export function isInvoiceInDateRange(
  timestamp: string,
  range: SalesDateRange,
  now: Date = new Date()
): boolean {
  if (range === 'all') {
    return true;
  }

  const invoiceKey = getIstDateKey(timestamp);
  if (!invoiceKey) {
    return false;
  }

  const todayKey = getIstDateKey(now);
  if (range === 'today') {
    return invoiceKey === todayKey;
  }

  // Last 7 days inclusive: today and the previous 6 IST calendar days
  const todayUtcMidnight = Date.parse(`${todayKey}T00:00:00Z`);
  const invoiceUtcMidnight = Date.parse(`${invoiceKey}T00:00:00Z`);
  if (Number.isNaN(todayUtcMidnight) || Number.isNaN(invoiceUtcMidnight)) {
    return false;
  }
  const diffDays = Math.floor((todayUtcMidnight - invoiceUtcMidnight) / 86_400_000);
  return diffDays >= 0 && diffDays <= 6;
}

export function filterInvoices(
  invoices: readonly Invoice[],
  filters: SalesFilterOptions,
  now: Date = new Date()
): Invoice[] {
  const query = filters.searchQuery.trim().toLowerCase();
  const digitsQuery = query.replace(/\D/g, '');

  return invoices
    .filter((invoice) => {
      if (!isInvoiceInDateRange(invoice.timestamp, filters.dateRange, now)) {
        return false;
      }
      if (
        filters.paymentMethod !== 'all' &&
        invoice.paymentMethod !== filters.paymentMethod
      ) {
        return false;
      }
      if (
        filters.deliveryStatus !== 'all' &&
        invoice.deliveryStatus !== filters.deliveryStatus
      ) {
        return false;
      }
      if (query) {
        const matchesId = invoice.invoiceId.toLowerCase().includes(query);
        const matchesName = (invoice.customerName ?? '').toLowerCase().includes(query);
        const matchesMobile =
          digitsQuery.length > 0 && invoice.customerMobile.includes(digitsQuery);
        const matchesGuest =
          !invoice.customerMobile && 'walk-in guest'.includes(query);
        if (!matchesId && !matchesName && !matchesMobile && !matchesGuest) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function computeSalesKpis(invoices: readonly Invoice[]): SalesKpiSummary {
  let grossRevenue = 0;
  let totalRefunds = 0;
  let refundedBillsCount = 0;
  let totalUnitsSold = 0;
  let upi = 0;
  let cash = 0;
  let card = 0;

  for (const inv of invoices) {
    const amount = Number.isFinite(inv.grandTotal) ? inv.grandTotal : 0;
    grossRevenue += amount;

    for (const item of inv.items) {
      totalUnitsSold += Math.max(0, item.quantity);
    }

    if (inv.paymentMethod === 'upi') {
      upi += amount;
    } else if (inv.paymentMethod === 'cash') {
      cash += amount;
    } else if (inv.paymentMethod === 'card') {
      card += amount;
    } else if (inv.paymentMethod === 'khata') {
      const paidNow =
        typeof inv.amountPaid === 'number' && Number.isFinite(inv.amountPaid)
          ? Math.max(0, Math.min(amount, inv.amountPaid))
          : 0;
      if (paidNow > 0) {
        if (inv.paidNowMethod === 'upi') {
          upi += paidNow;
        } else if (inv.paidNowMethod === 'card') {
          card += paidNow;
        } else {
          cash += paidNow;
        }
      }
    }

    const invoiceRefunds = inv.returns ?? [];
    if (invoiceRefunds.length > 0) {
      refundedBillsCount += 1;
      for (const rec of invoiceRefunds) {
        const refAmt = Number.isFinite(rec.totalRefund) ? Math.max(0, rec.totalRefund) : 0;
        totalRefunds += refAmt;
        if (rec.refundMethod === 'upi') {
          upi -= refAmt;
        } else if (rec.refundMethod === 'cash') {
          cash -= refAmt;
        } else if (rec.refundMethod === 'card') {
          card -= refAmt;
        }
      }
    } else if (typeof inv.refundedTotal === 'number' && inv.refundedTotal > 0) {
      refundedBillsCount += 1;
      totalRefunds += inv.refundedTotal;
      if (inv.paymentMethod === 'upi') {
        upi -= inv.refundedTotal;
      } else if (inv.paymentMethod === 'cash') {
        cash -= inv.refundedTotal;
      } else if (inv.paymentMethod === 'card') {
        card -= inv.refundedTotal;
      }
    }
  }

  const billCount = invoices.length;
  const roundedGross = roundMoney(grossRevenue);
  const roundedRefunds = roundMoney(totalRefunds);
  const netRevenue = Math.max(0, roundMoney(roundedGross - roundedRefunds));
  const avgBillValue = billCount > 0 ? roundMoney(netRevenue / billCount) : 0;

  return {
    totalRevenue: netRevenue,
    grossRevenue: roundedGross,
    totalRefunds: roundedRefunds,
    netRevenue,
    refundedBillsCount,
    billCount,
    totalUnitsSold,
    avgBillValue,
    paymentBreakdown: {
      upi: roundMoney(upi),
      cash: roundMoney(cash),
      card: roundMoney(card),
    },
  };
}

/**
 * Escapes a value for CSV and neutralizes spreadsheet formula injection (=, +, -, @, tab, CR).
 */
function escapeSafeCsvCell(raw: string | number): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function serializeSalesToCsv(invoices: readonly Invoice[]): string {
  const headers = [
    'Invoice ID',
    'Date & Time (IST)',
    'Customer Mobile',
    'Customer Name',
    'Items Count',
    'Subtotal (INR)',
    'Discount (INR)',
    'GST Included (INR)',
    'Grand Total (INR)',
    'Payment Method',
    'Delivery Mode',
    'Delivery Status',
  ];

  const rows = invoices.map((inv) => {
    const unitsCount = inv.items.reduce((sum, item) => sum + item.quantity, 0);
    const mobileDisplay = inv.customerMobile ? `+91 ${inv.customerMobile}` : 'Walk-in Guest';
    return [
      inv.invoiceId,
      formatIstDateTime(inv.timestamp),
      mobileDisplay,
      inv.customerName ?? '',
      unitsCount,
      inv.subtotal.toFixed(2),
      inv.discountTotal.toFixed(2),
      inv.taxTotal.toFixed(2),
      inv.grandTotal.toFixed(2),
      inv.paymentMethod.toUpperCase(),
      inv.deliveryMode,
      inv.deliveryStatus,
    ]
      .map(escapeSafeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function downloadSalesCsv(invoices: readonly Invoice[], now: Date = new Date()): string {
  const csvContent = serializeSalesToCsv(invoices);
  const dateKey = getIstDateKey(now) || 'export';
  const filename = `mallscan-sales-${dateKey}.csv`;

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);

  return filename;
}
