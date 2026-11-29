import type {
  CartItem,
  Invoice,
  InvoiceReturnItem,
  InvoiceReturnRecord,
  InvoiceReturnStatus,
  PaymentMethod,
  ReturnReason,
  ShopSettings,
} from '../types/pos';
import { formatINR, isValidIndianMobile } from './barcodeUtils';
import { roundMoney } from './billingEngine';
import { formatPaymentMethodLabel } from './checkoutUtils';
import type { IStorageRepository } from './storageRepo';

export interface ReturnLineInput {
  barcode: string;
  qty: number;
  restocked: boolean;
}

export interface ReturnableLineInfo {
  item: CartItem;
  purchasedQty: number;
  alreadyReturnedQty: number;
  remainingQty: number;
  alreadyRefundedAmount: number;
  lineEffectivePaidTotal: number;
  effectiveUnitPaid: number;
}

export interface ReturnPreviewCalculation {
  items: InvoiceReturnItem[];
  totalRefund: number;
  totalUnitsReturned: number;
  restockedUnits: number;
  resultingStatus: InvoiceReturnStatus;
}

export interface ProcessInvoiceReturnParams {
  invoice: Invoice;
  returnLines: readonly ReturnLineInput[];
  refundMethod: PaymentMethod;
  reason: ReturnReason;
  repo: Pick<
    IStorageRepository,
    'adjustStock' | 'updateInvoice' | 'getCustomer' | 'saveCustomer'
  >;
  now?: Date;
}

export interface ProcessInvoiceReturnResult {
  updatedInvoice: Invoice;
  returnRecord: InvoiceReturnRecord;
  restockedUnits: number;
}

/**
 * Returns whether a return reason should default to NOT restocking inventory.
 */
export function shouldDefaultUnrestocked(reason: ReturnReason): boolean {
  return reason === 'Damaged / Defective' || reason === 'Expired';
}

/**
 * Aggregates already-returned quantities and refunded amounts per barcode across all
 * prior return records on an invoice.
 */
export function getAlreadyReturnedMaps(invoice: Invoice): {
  qtyByBarcode: Map<string, number>;
  refundByBarcode: Map<string, number>;
} {
  const qtyByBarcode = new Map<string, number>();
  const refundByBarcode = new Map<string, number>();

  for (const record of invoice.returns ?? []) {
    for (const item of record.items) {
      qtyByBarcode.set(item.barcode, (qtyByBarcode.get(item.barcode) ?? 0) + item.returnedQty);
      refundByBarcode.set(
        item.barcode,
        roundMoney((refundByBarcode.get(item.barcode) ?? 0) + item.refundAmount)
      );
    }
  }

  return { qtyByBarcode, refundByBarcode };
}

/**
 * Allocates invoice.grandTotal proportionally across invoice.items by each item's
 * net lineTotal so pro-rata refunds respect item and bill-level discounts and sum
 * exactly to invoice.grandTotal without rounding drift.
 */
export function computeLineEffectivePaidTotals(invoice: Invoice): Map<string, number> {
  const result = new Map<string, number>();
  const items = invoice.items;
  if (items.length === 0) {
    return result;
  }

  const netLineSum = roundMoney(
    items.reduce((sum, item) => sum + Math.max(0, item.lineTotal), 0)
  );
  const grandTotal = Math.max(0, roundMoney(invoice.grandTotal));

  if (netLineSum <= 0 || grandTotal <= 0) {
    for (const item of items) {
      result.set(item.barcode, 0);
    }
    return result;
  }

  let lastPositiveIdx = -1;
  for (let i = items.length - 1; i >= 0; i -= 1) {
    if (items[i].lineTotal > 0) {
      lastPositiveIdx = i;
      break;
    }
  }

  let allocatedSoFar = 0;
  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (item.lineTotal <= 0) {
      result.set(item.barcode, 0);
      continue;
    }
    if (i === lastPositiveIdx) {
      result.set(item.barcode, Math.max(0, roundMoney(grandTotal - allocatedSoFar)));
    } else {
      const share = roundMoney((item.lineTotal / netLineSum) * grandTotal);
      result.set(item.barcode, share);
      allocatedSoFar = roundMoney(allocatedSoFar + share);
    }
  }

  return result;
}

/**
 * Returns returnability metadata for every line item on an invoice.
 */
export function getReturnableItems(invoice: Invoice): ReturnableLineInfo[] {
  const { qtyByBarcode, refundByBarcode } = getAlreadyReturnedMaps(invoice);
  const effectivePaidMap = computeLineEffectivePaidTotals(invoice);

  return invoice.items.map((item) => {
    const alreadyReturnedQty = qtyByBarcode.get(item.barcode) ?? 0;
    const remainingQty = Math.max(0, item.quantity - alreadyReturnedQty);
    const alreadyRefundedAmount = refundByBarcode.get(item.barcode) ?? 0;
    const lineEffectivePaidTotal = effectivePaidMap.get(item.barcode) ?? 0;
    const effectiveUnitPaid =
      item.quantity > 0 ? roundMoney(lineEffectivePaidTotal / item.quantity) : 0;

    return {
      item,
      purchasedQty: item.quantity,
      alreadyReturnedQty,
      remainingQty,
      alreadyRefundedAmount,
      lineEffectivePaidTotal,
      effectiveUnitPaid,
    };
  });
}

/**
 * Pure validator & pro-rata refund calculator for an invoice return selection.
 * Throws a clear Error if any quantity is invalid or exceeds remaining returnable qty.
 */
export function calculateInvoiceReturnPreview(
  invoice: Invoice,
  returnLines: readonly ReturnLineInput[]
): ReturnPreviewCalculation {
  if (invoice.returnStatus === 'full') {
    throw new Error('This invoice has already been fully refunded.');
  }

  const activeLines = returnLines.filter((line) => line.qty !== 0);
  if (activeLines.length === 0) {
    throw new Error('Select at least 1 unit to return.');
  }

  const returnableList = getReturnableItems(invoice);
  const returnableByBarcode = new Map<string, ReturnableLineInfo>(
    returnableList.map((info) => [info.item.barcode, info])
  );

  const seenBarcodes = new Set<string>();
  const computedItems: InvoiceReturnItem[] = [];

  for (const line of activeLines) {
    if (seenBarcodes.has(line.barcode)) {
      throw new Error(`Duplicate return line for barcode ${line.barcode}.`);
    }
    seenBarcodes.add(line.barcode);

    const info = returnableByBarcode.get(line.barcode);
    if (!info) {
      throw new Error(`Item ${line.barcode} does not belong to invoice ${invoice.invoiceId}.`);
    }

    if (!Number.isInteger(line.qty) || line.qty <= 0) {
      throw new Error(`Return quantity for ${info.item.name} must be a positive whole number.`);
    }

    if (line.qty > info.remainingQty) {
      throw new Error(
        `Cannot return ${line.qty} of ${info.item.name}; only ${info.remainingQty} remaining.`
      );
    }

    const lineRemainingPaid = Math.max(
      0,
      roundMoney(info.lineEffectivePaidTotal - info.alreadyRefundedAmount)
    );

    const refundAmount =
      line.qty === info.remainingQty
        ? lineRemainingPaid
        : Math.min(
            lineRemainingPaid,
            roundMoney((info.lineEffectivePaidTotal * line.qty) / info.purchasedQty)
          );

    computedItems.push({
      barcode: info.item.barcode,
      name: info.item.name,
      returnedQty: line.qty,
      refundAmount: Math.max(0, refundAmount),
      restocked: Boolean(line.restocked),
    });
  }

  // Determine whether all purchased units on the entire invoice are now returned
  let allReturned = true;
  for (const info of returnableList) {
    const returningNow =
      computedItems.find((ci) => ci.barcode === info.item.barcode)?.returnedQty ?? 0;
    if (info.alreadyReturnedQty + returningNow < info.purchasedQty) {
      allReturned = false;
      break;
    }
  }

  const alreadyRefundedInvoiceTotal = roundMoney(invoice.refundedTotal ?? 0);
  const maxRemainingInvoiceRefund = Math.max(
    0,
    roundMoney(invoice.grandTotal - alreadyRefundedInvoiceTotal)
  );

  let totalRefund = roundMoney(
    computedItems.reduce((sum, item) => sum + item.refundAmount, 0)
  );

  // Clamp or reconcile exact last-paisa remainder so refund never exceeds paid total
  // and full return always equals 100% of invoice.grandTotal.
  if (computedItems.length > 0) {
    const lastIdx = computedItems.length - 1;
    if (totalRefund > maxRemainingInvoiceRefund) {
      const excess = roundMoney(totalRefund - maxRemainingInvoiceRefund);
      computedItems[lastIdx] = {
        ...computedItems[lastIdx],
        refundAmount: Math.max(0, roundMoney(computedItems[lastIdx].refundAmount - excess)),
      };
      totalRefund = roundMoney(
        computedItems.reduce((sum, item) => sum + item.refundAmount, 0)
      );
    } else if (allReturned && totalRefund < maxRemainingInvoiceRefund) {
      const diff = roundMoney(maxRemainingInvoiceRefund - totalRefund);
      computedItems[lastIdx] = {
        ...computedItems[lastIdx],
        refundAmount: roundMoney(computedItems[lastIdx].refundAmount + diff),
      };
      totalRefund = maxRemainingInvoiceRefund;
    }
  }

  const totalUnitsReturned = computedItems.reduce((sum, item) => sum + item.returnedQty, 0);
  const restockedUnits = computedItems.reduce(
    (sum, item) => sum + (item.restocked ? item.returnedQty : 0),
    0
  );

  return {
    items: computedItems,
    totalRefund,
    totalUnitsReturned,
    restockedUnits,
    resultingStatus: allReturned ? 'full' : 'partial',
  };
}

/**
 * Atomically validates and processes a partial or full invoice return:
 * 1. Validates quantities against remaining returnable units
 * 2. Computes pro-rata refund accounting for item & bill discounts
 * 3. Restocks inventory for every line where restocked === true
 * 4. Appends InvoiceReturnRecord & updates invoice.refundedTotal / returnStatus
 * 5. Reduces Customer.totalSpent (clamped >= 0) for registered customers
 */
export function processInvoiceReturn({
  invoice,
  returnLines,
  refundMethod,
  reason,
  repo,
  now = new Date(),
}: ProcessInvoiceReturnParams): ProcessInvoiceReturnResult {
  const preview = calculateInvoiceReturnPreview(invoice, returnLines);

  // Restock selected items into inventory
  for (const item of preview.items) {
    if (item.restocked && item.returnedQty > 0) {
      repo.adjustStock(item.barcode, item.returnedQty);
    }
  }

  const existingReturns = invoice.returns ?? [];
  const returnRecord: InvoiceReturnRecord = {
    returnId: `RET-${invoice.invoiceId}-${existingReturns.length + 1}`,
    timestamp: now.toISOString(),
    items: preview.items,
    totalRefund: preview.totalRefund,
    refundMethod,
    reason,
  };

  const nextRefundedTotal = roundMoney((invoice.refundedTotal ?? 0) + preview.totalRefund);
  const updatedInvoice: Invoice = {
    ...invoice,
    returns: [...existingReturns, returnRecord],
    refundedTotal: Math.min(invoice.grandTotal, nextRefundedTotal),
    returnStatus: preview.resultingStatus,
  };

  repo.updateInvoice(updatedInvoice);

  // Reduce Customer.totalSpent cleanly for registered customers
  if (isValidIndianMobile(invoice.customerMobile)) {
    const existingCustomer = repo.getCustomer(invoice.customerMobile);
    if (existingCustomer) {
      repo.saveCustomer({
        ...existingCustomer,
        totalSpent: Math.max(0, roundMoney(existingCustomer.totalSpent - preview.totalRefund)),
      });
    }
  }

  return {
    updatedInvoice,
    returnRecord,
    restockedUnits: preview.restockedUnits,
  };
}

/**
 * Formats a clear, friendly WhatsApp refund confirmation note for the customer.
 */
export function formatRefundWhatsAppMessage(
  invoice: Invoice,
  returnRecord: InvoiceReturnRecord,
  settings: ShopSettings
): string {
  const customerGreeting =
    invoice.customerName &&
    invoice.customerName.trim() &&
    invoice.customerName.trim().toLowerCase() !== 'walk-in guest'
      ? `Namaste ${invoice.customerName.trim()}!`
      : 'Namaste!';

  const itemLines = returnRecord.items.map(
    (item) => `• ${item.name} × ${item.returnedQty} — ${formatINR(item.refundAmount)}`
  );

  return [
    `🙏 ${customerGreeting}`,
    `Refund processed at *${settings.shopName}*`,
    `Refund ID: ${returnRecord.returnId}`,
    `Original Bill: ${invoice.invoiceId}`,
    '',
    '*Returned Items:*',
    ...itemLines,
    '',
    `*Total Refunded: ${formatINR(returnRecord.totalRefund)}* (${formatPaymentMethodLabel(
      returnRecord.refundMethod
    )})`,
    `Reason: ${returnRecord.reason}`,
    '',
    `Thank you for shopping with ${settings.shopName}!`,
  ].join('\n');
}
