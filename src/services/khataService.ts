import type {
  Customer,
  KhataEntryType,
  KhataTransaction,
  PaidNowMethod,
  ShopSettings,
} from '../types/pos';
import type { IStorageRepository } from './storageRepo';
import { roundMoney } from './billingEngine';
import { isValidIndianMobile } from './barcodeUtils';
import { formatIstDateTime, formatPaymentMethodLabel } from './checkoutUtils';
import { buildWhatsAppUrl } from './deliveryRouter';
import { getIstDateKey } from './salesAnalytics';

export interface AddCreditToKhataInput {
  customerMobile: string;
  customerName?: string;
  amount: number;
  type?: Extract<KhataEntryType, 'credit_sale' | 'manual_credit'>;
  invoiceId?: string;
  note?: string;
  repo: IStorageRepository;
  timestamp?: string;
}

export interface RecordKhataPaymentInput {
  customerMobile: string;
  amount: number;
  paymentMethod: PaidNowMethod;
  note?: string;
  repo: IStorageRepository;
  timestamp?: string;
}

export interface KhataMutationResult {
  customer: Customer;
  transaction: KhataTransaction;
}

export interface KhataKpiSummary {
  totalPendingUdhaar: number;
  customersWithDueCount: number;
  collectedToday: number;
  newUdhaarToday: number;
}

function generateKhataTxId(prefix: string): string {
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${Date.now()}-${rand}`;
}

function formatPlainRupees(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.max(0, roundMoney(amount)) : 0;
  return `₹${safe.toFixed(2)}`;
}

/**
 * Atomically adds credit (Udhaar) to a customer's Khata balance and records a ledger entry.
 */
export function addCreditToKhata({
  customerMobile,
  customerName,
  amount,
  type = 'credit_sale',
  invoiceId,
  note,
  repo,
  timestamp = new Date().toISOString(),
}: AddCreditToKhataInput): KhataMutationResult {
  const mobile = customerMobile.trim();
  if (!isValidIndianMobile(mobile)) {
    throw new Error('A valid 10-digit Indian mobile number is required for Khata entries.');
  }

  const cleanAmount = roundMoney(amount);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error('Credit amount must be greater than ₹0.00.');
  }

  const existing = repo.getCustomer(mobile);
  const currentBalance = Math.max(0, roundMoney(existing?.creditBalance ?? 0));
  const nextBalance = roundMoney(currentBalance + cleanAmount);

  const updatedCustomer: Customer = {
    mobile,
    name: customerName?.trim() || existing?.name,
    totalVisits: existing?.totalVisits ?? 0,
    totalSpent: existing?.totalSpent ?? 0,
    lastVisit: existing?.lastVisit || timestamp,
    creditBalance: nextBalance,
  };
  repo.saveCustomer(updatedCustomer);

  const transaction: KhataTransaction = {
    id: generateKhataTxId(type === 'manual_credit' ? 'KHT-OLD' : 'KHT-SALE'),
    customerMobile: mobile,
    timestamp,
    type,
    amount: cleanAmount,
    ...(invoiceId && invoiceId.trim() ? { invoiceId: invoiceId.trim() } : {}),
    ...(note && note.trim() ? { note: note.trim() } : {}),
    balanceAfter: nextBalance,
  };
  repo.recordKhataTransaction(transaction);

  return { customer: updatedCustomer, transaction };
}

/**
 * Atomically records a Khata payment from a customer, decrementing creditBalance (clamped >= 0)
 * and appending a `payment_received` ledger entry.
 */
export function recordKhataPayment({
  customerMobile,
  amount,
  paymentMethod,
  note,
  repo,
  timestamp = new Date().toISOString(),
}: RecordKhataPaymentInput): KhataMutationResult {
  const mobile = customerMobile.trim();
  if (!isValidIndianMobile(mobile)) {
    throw new Error('A valid 10-digit Indian mobile number is required to record payment.');
  }

  const parsedAmount = roundMoney(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    throw new Error('Payment amount must be greater than ₹0.00.');
  }

  const existing = repo.getCustomer(mobile);
  if (!existing) {
    throw new Error('Customer record not found in Khata.');
  }

  const currentBalance = Math.max(0, roundMoney(existing.creditBalance ?? 0));
  if (currentBalance <= 0) {
    throw new Error('This customer has no pending Khata balance.');
  }

  // Cap applied payment to current due so overpayment cannot break ledger balance math
  const appliedAmount = roundMoney(Math.min(currentBalance, parsedAmount));
  const nextBalance = Math.max(0, roundMoney(currentBalance - appliedAmount));

  const updatedCustomer: Customer = {
    ...existing,
    creditBalance: nextBalance,
    lastVisit: timestamp,
  };
  repo.saveCustomer(updatedCustomer);

  const transaction: KhataTransaction = {
    id: generateKhataTxId('KHT-PAY'),
    customerMobile: mobile,
    timestamp,
    type: 'payment_received',
    amount: appliedAmount,
    paymentMethod,
    ...(note && note.trim() ? { note: note.trim() } : {}),
    balanceAfter: nextBalance,
  };
  repo.recordKhataTransaction(transaction);

  return { customer: updatedCustomer, transaction };
}

/**
 * Builds a polite, zero-cost WhatsApp payment reminder deep link with optional shop UPI ID.
 */
export function buildKhataReminderWhatsAppUrl(
  customer: Customer,
  settings: ShopSettings
): string {
  if (!isValidIndianMobile(customer.mobile)) {
    throw new Error('Customer does not have a valid 10-digit Indian mobile number.');
  }
  const balance = Math.max(0, roundMoney(customer.creditBalance ?? 0));
  const shopName = settings.shopName.trim() || 'MallScan POS';
  const greetingName = customer.name?.trim() || 'Valued Customer';
  const upiId = settings.upiId.trim();

  const lines: string[] = [
    `🙏 Namaste ${greetingName},`,
    `Gentle reminder from *${shopName}*: Your pending Khata balance is *${formatPlainRupees(balance)}*.`,
  ];

  if (upiId) {
    lines.push(`UPI ID: *${upiId}* (Pay directly via GPay / PhonePe / Paytm)`);
  }

  lines.push('');
  lines.push(`Thank you for shopping with *${shopName}*! 😊`);

  return buildWhatsAppUrl(customer.mobile, lines.join('\n'));
}

/**
 * Builds a zero-cost WhatsApp receipt confirming a Khata payment received.
 */
export function buildKhataPaymentReceiptWhatsAppUrl(
  customer: Customer,
  paymentTx: KhataTransaction,
  settings: ShopSettings
): string {
  if (!isValidIndianMobile(customer.mobile)) {
    throw new Error('Customer does not have a valid 10-digit Indian mobile number.');
  }
  const shopName = settings.shopName.trim() || 'MallScan POS';
  const greetingName = customer.name?.trim() || 'Valued Customer';
  const methodLabel = paymentTx.paymentMethod
    ? formatPaymentMethodLabel(paymentTx.paymentMethod)
    : 'Cash';
  const remaining = Math.max(0, roundMoney(paymentTx.balanceAfter));

  const lines: string[] = [
    `🙏 Namaste ${greetingName}!`,
    `Thank you for your Khata payment of *${formatPlainRupees(paymentTx.amount)}* via *${methodLabel}* at *${shopName}*.`,
    `Date: ${formatIstDateTime(paymentTx.timestamp)}`,
    remaining <= 0
      ? `*Updated Khata Balance: ₹0.00 — Settled!* ✅`
      : `*Updated Remaining Khata Balance: ${formatPlainRupees(remaining)}*`,
  ];

  if (paymentTx.note?.trim()) {
    lines.push(`Note: ${paymentTx.note.trim()}`);
  }

  lines.push('');
  lines.push(`We appreciate your trust in *${shopName}*! 😊`);

  return buildWhatsAppUrl(customer.mobile, lines.join('\n'));
}

/**
 * Computes top-level Khata KPIs using Asia/Kolkata (IST) calendar boundaries for Today metrics.
 */
export function computeKhataKpis(
  customers: readonly Customer[],
  transactions: readonly KhataTransaction[],
  now: Date = new Date()
): KhataKpiSummary {
  let totalPendingUdhaar = 0;
  let customersWithDueCount = 0;

  for (const customer of customers) {
    const due = roundMoney(customer.creditBalance ?? 0);
    if (due > 0) {
      totalPendingUdhaar += due;
      customersWithDueCount += 1;
    }
  }

  const todayKey = getIstDateKey(now);
  let collectedToday = 0;
  let newUdhaarToday = 0;

  for (const tx of transactions) {
    if (getIstDateKey(tx.timestamp) !== todayKey) {
      continue;
    }
    const amt = Number.isFinite(tx.amount) ? Math.max(0, tx.amount) : 0;
    if (tx.type === 'payment_received') {
      collectedToday += amt;
    } else if (tx.type === 'credit_sale' || tx.type === 'manual_credit') {
      newUdhaarToday += amt;
    }
  }

  return {
    totalPendingUdhaar: roundMoney(totalPendingUdhaar),
    customersWithDueCount,
    collectedToday: roundMoney(collectedToday),
    newUdhaarToday: roundMoney(newUdhaarToday),
  };
}

function escapeSafeCsvCell(raw: string | number): string {
  const str = String(raw ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Serializes Khata customer balances + last activity into a formula-safe CSV string.
 */
export function serializeKhataToCsv(
  customers: readonly Customer[],
  transactions: readonly KhataTransaction[]
): string {
  const lastTxByMobile = new Map<string, KhataTransaction>();
  for (const tx of transactions) {
    const prev = lastTxByMobile.get(tx.customerMobile);
    if (!prev || Date.parse(tx.timestamp) > Date.parse(prev.timestamp)) {
      lastTxByMobile.set(tx.customerMobile, tx);
    }
  }

  const headers = [
    'Customer Mobile',
    'Customer Name',
    'Pending Khata Balance (INR)',
    'Status',
    'Total Visits',
    'Total Spent (INR)',
    'Last Activity (IST)',
  ];

  const sorted = [...customers].sort(
    (a, b) => (b.creditBalance ?? 0) - (a.creditBalance ?? 0)
  );

  const rows = sorted.map((c) => {
    const due = Math.max(0, roundMoney(c.creditBalance ?? 0));
    const lastTx = lastTxByMobile.get(c.mobile);
    const lastActivityIso = lastTx?.timestamp || c.lastVisit;
    return [
      `+91 ${c.mobile}`,
      c.name ?? '',
      due.toFixed(2),
      due > 0 ? 'Pending Due' : 'Settled',
      c.totalVisits,
      roundMoney(c.totalSpent).toFixed(2),
      lastActivityIso ? formatIstDateTime(lastActivityIso) : '',
    ]
      .map(escapeSafeCsvCell)
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}

export function downloadKhataCsv(
  customers: readonly Customer[],
  transactions: readonly KhataTransaction[],
  now: Date = new Date()
): string {
  const csvContent = serializeKhataToCsv(customers, transactions);
  const dateKey = getIstDateKey(now) || 'export';
  const filename = `mallscan-khata-${dateKey}.csv`;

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
