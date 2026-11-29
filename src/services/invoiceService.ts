import type {
  BillDiscount,
  CartItem,
  CartSummary,
  Customer,
  Invoice,
  PaidNowMethod,
  PaymentMethod,
  ShopSettings,
} from '../types/pos';
import type { IStorageRepository } from './storageRepo';
import { calculateCartSummary, roundMoney } from './billingEngine';
import { isValidIndianMobile } from './barcodeUtils';
import { addCreditToKhata } from './khataService';

export interface FinalizeCheckoutCustomer {
  mobile: string;
  name?: string;
  isGuest?: boolean;
}

export interface FinalizeCheckoutInput {
  customer: FinalizeCheckoutCustomer;
  items: readonly CartItem[];
  billDiscount?: BillDiscount;
  paymentMethod: PaymentMethod;
  /** Optional immediate payment amount for split Khata/Udhaar checkout (0..grandTotal). */
  amountPaid?: number;
  /** Payment channel used for immediate split payment when paymentMethod === 'khata'. */
  paidNowMethod?: PaidNowMethod;
  /** Optional note attached to the Khata ledger entry. */
  khataNote?: string;
  settings: ShopSettings;
  repo: IStorageRepository;
  timestamp?: string;
}

export interface FinalizeCheckoutResult {
  invoice: Invoice;
  summary: CartSummary;
  updatedSettings: ShopSettings;
}

export function formatInvoiceId(prefix: string, sequenceNumber: number): string {
  const cleanPrefix = prefix.trim() || 'INV-2026-';
  const cleanSeq = Math.max(1, Math.floor(sequenceNumber));
  return `${cleanPrefix}${String(cleanSeq).padStart(4, '0')}`;
}

/**
 * Atomic checkout finalization service:
 * 1. Generates sequential invoiceId from settings prefix + nextInvoiceNumber
 * 2. Increments and persists nextInvoiceNumber in StorageRepository
 * 3. Persists immutable Invoice record (including amountPaid & creditDue for Khata)
 * 4. Deducts sold quantities from Product.stockQty (clamped at >= 0)
 * 5. Updates Customer visit count, totalSpent, and (when creditDue > 0) logs a Khata credit_sale
 */
export function finalizeCheckout({
  customer,
  items,
  billDiscount = { type: 'flat', value: 0 },
  paymentMethod,
  amountPaid,
  paidNowMethod,
  khataNote,
  settings,
  repo,
  timestamp = new Date().toISOString(),
}: FinalizeCheckoutInput): FinalizeCheckoutResult {
  const validItems = items.filter((item) => item.quantity > 0);
  if (validItems.length === 0) {
    throw new Error('Cannot finalize checkout with an empty cart.');
  }

  const isGuest = Boolean(customer.isGuest) || customer.mobile.trim().length === 0;
  const cleanMobile = isGuest ? '' : customer.mobile.trim();
  const cleanCustomerName = customer.name?.trim() || undefined;

  if (paymentMethod === 'khata' && (isGuest || !isValidIndianMobile(cleanMobile))) {
    throw new Error('A valid 10-digit customer mobile number is required for Khata / Udhaar checkout.');
  }

  const summary = calculateCartSummary(validItems, billDiscount, settings.enableGst);

  const resolvedAmountPaid =
    paymentMethod === 'khata'
      ? roundMoney(Math.max(0, Math.min(summary.grandTotal, amountPaid ?? 0)))
      : summary.grandTotal;
  const resolvedCreditDue =
    paymentMethod === 'khata'
      ? roundMoney(Math.max(0, summary.grandTotal - resolvedAmountPaid))
      : 0;
  const resolvedPaidNowMethod: PaidNowMethod | undefined =
    paymentMethod === 'khata' && resolvedAmountPaid > 0
      ? (paidNowMethod ?? 'cash')
      : undefined;

  // Read authoritative invoice sequence number from repository to prevent collisions
  const storedSettings = repo.getSettings();
  const sequenceNumber = Math.max(
    1,
    Math.floor(storedSettings.nextInvoiceNumber || settings.nextInvoiceNumber || 1)
  );
  const invoiceId = formatInvoiceId(settings.invoicePrefix, sequenceNumber);

  // Persist incremented nextInvoiceNumber first
  const updatedSettings = repo.saveSettings({
    ...storedSettings,
    ...settings,
    nextInvoiceNumber: sequenceNumber + 1,
  });

  // Snapshot immutable CartItem array with normalized lineTotals
  const immutableItems: CartItem[] = validItems.map((item) => {
    const qty = Math.max(1, Math.floor(item.quantity));
    const gross = roundMoney(item.unitPrice * qty);
    const disc = roundMoney(Math.min(gross, Math.max(0, item.discountAmount)));
    return {
      barcode: item.barcode,
      name: item.name,
      packSize: item.packSize,
      unitPrice: roundMoney(item.unitPrice),
      mrp: roundMoney(item.mrp),
      gstRate: item.gstRate,
      quantity: qty,
      discountAmount: disc,
      lineTotal: roundMoney(Math.max(0, gross - disc)),
    };
  });

  // Update returning/new customer stats first (preserving existing creditBalance)
  let khataBalanceAfter: number | undefined;
  if (!isGuest && cleanMobile) {
    const existingCustomer = repo.getCustomer(cleanMobile);
    const updatedCustomer: Customer = {
      mobile: cleanMobile,
      name: cleanCustomerName || existingCustomer?.name,
      totalVisits: (existingCustomer?.totalVisits ?? 0) + 1,
      totalSpent: roundMoney((existingCustomer?.totalSpent ?? 0) + summary.grandTotal),
      lastVisit: timestamp,
      creditBalance: roundMoney(existingCustomer?.creditBalance ?? 0),
    };
    repo.saveCustomer(updatedCustomer);

    if (resolvedCreditDue > 0) {
      const khataResult = addCreditToKhata({
        customerMobile: cleanMobile,
        customerName: cleanCustomerName || existingCustomer?.name,
        amount: resolvedCreditDue,
        type: 'credit_sale',
        invoiceId,
        note: khataNote?.trim() || undefined,
        repo,
        timestamp,
      });
      khataBalanceAfter = khataResult.customer.creditBalance ?? resolvedCreditDue;
    }
  }

  const invoice: Invoice = {
    invoiceId,
    timestamp,
    customerMobile: cleanMobile,
    customerName: cleanCustomerName,
    items: immutableItems,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: summary.taxTotal,
    grandTotal: summary.grandTotal,
    paymentMethod,
    amountPaid: resolvedAmountPaid,
    creditDue: resolvedCreditDue,
    ...(resolvedPaidNowMethod ? { paidNowMethod: resolvedPaidNowMethod } : {}),
    ...(typeof khataBalanceAfter === 'number' ? { khataBalanceAfter } : {}),
    deliveryMode: updatedSettings.deliveryMode,
    deliveryStatus: 'pending',
  };

  const savedInvoice = repo.saveInvoice(invoice);

  // Deduct sold quantities from matching products (clamped at >= 0 inside StorageRepository)
  for (const item of immutableItems) {
    repo.adjustStock(item.barcode, -item.quantity);
  }

  return {
    invoice: savedInvoice,
    summary,
    updatedSettings,
  };
}
