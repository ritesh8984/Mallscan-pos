import type { CartSummary, Invoice, ShopSettings } from '../types/pos';
import { calculateCartSummary, roundMoney } from './billingEngine';
import { formatIstDateTime, formatPaymentMethodLabel } from './checkoutUtils';

export interface FormatBillOptions {
  pdfUrl?: string;
}

function formatPlainInr(amount: number): string {
  const safe = Number.isFinite(amount) ? roundMoney(amount) : 0;
  return `₹${safe.toFixed(2)}`;
}

function resolveCustomerGreetingName(invoice: Invoice): string {
  const trimmed = invoice.customerName?.trim() ?? '';
  if (!trimmed || trimmed.toLowerCase() === 'walk-in guest') {
    return 'Valued Customer';
  }
  return trimmed;
}

/**
 * Reconstructs a full CartSummary (units, GST slabs, MRP + discount savings) from a stored Invoice
 * so historical bills render identically in Thermal Preview, WhatsApp/SMS text, and 80mm PDF export.
 */
export function reconstructCartSummaryFromInvoice(
  invoice: Invoice,
  fallbackEnableGst: boolean
): CartSummary {
  const itemDiscountTotal = roundMoney(
    invoice.items.reduce((sum, item) => sum + Math.max(0, item.discountAmount), 0)
  );
  const billDiscountValue = Math.max(
    0,
    roundMoney(invoice.discountTotal - itemDiscountTotal)
  );

  const hasTaxableItems = invoice.items.some((item) => item.gstRate > 0 && item.lineTotal > 0);
  const gstEnabledForInvoice =
    invoice.taxTotal > 0 ? true : hasTaxableItems ? false : fallbackEnableGst;

  return calculateCartSummary(
    invoice.items,
    { type: 'flat', value: billDiscountValue },
    gstEnabledForInvoice
  );
}

/**
 * Formats a warm, mall-style personalized greeting, concise itemized receipt summary,
 * optional hosted PDF download link, and warm closing thank-you for WhatsApp & SMS.
 */
export function formatBillForMessaging(
  invoice: Invoice,
  settings: ShopSettings,
  options: FormatBillOptions = {}
): string {
  const summary = reconstructCartSummaryFromInvoice(invoice, settings.enableGst);
  const shopName = settings.shopName.trim() || 'MallScan POS';
  const greetingName = resolveCustomerGreetingName(invoice);
  const lines: string[] = [];

  // Opening Personalized Greeting
  lines.push(`🙏 Namaste ${greetingName}!`);
  lines.push(`Thank you for shopping at *${shopName}*! Here is your digital bill:`);
  lines.push('');

  // Concise Shop & Invoice Summary
  if (settings.address.trim()) {
    lines.push(settings.address.trim());
  }
  if (settings.phone.trim()) {
    lines.push(`Ph: +91 ${settings.phone.trim()}`);
  }
  if (summary.gstEnabled && settings.gstin.trim()) {
    lines.push(`GSTIN: ${settings.gstin.trim().toUpperCase()}`);
  }

  lines.push('------------------------');
  lines.push(`Bill No: ${invoice.invoiceId}`);
  lines.push(`Date: ${formatIstDateTime(invoice.timestamp)}`);
  lines.push(`Payment: ${formatPaymentMethodLabel(invoice.paymentMethod).toUpperCase()}`);
  lines.push('------------------------');

  invoice.items.forEach((item, index) => {
    const label = item.packSize ? `${item.name} (${item.packSize})` : item.name;
    lines.push(
      `${index + 1}. ${label} — ${item.quantity} x ${formatPlainInr(item.unitPrice)} = ${formatPlainInr(item.lineTotal)}`
    );
    if (item.discountAmount > 0) {
      lines.push(`   Disc: -${formatPlainInr(item.discountAmount)}`);
    }
  });

  lines.push('------------------------');
  lines.push(
    `Subtotal (${summary.totalUnits} ${summary.totalUnits === 1 ? 'unit' : 'units'}): ${formatPlainInr(invoice.subtotal)}`
  );

  if (invoice.discountTotal > 0) {
    lines.push(`Discount: -${formatPlainInr(invoice.discountTotal)}`);
  }

  if (summary.gstEnabled && summary.taxTotal > 0) {
    lines.push(
      `Included GST: ${formatPlainInr(summary.taxTotal)} (CGST ${formatPlainInr(summary.cgstTotal)} + SGST ${formatPlainInr(summary.sgstTotal)})`
    );
  }

  lines.push(`*GRAND TOTAL: ${formatPlainInr(invoice.grandTotal)}*`);

  if (typeof invoice.creditDue === 'number' && invoice.creditDue > 0) {
    const paidNow =
      typeof invoice.amountPaid === 'number'
        ? Math.max(0, roundMoney(invoice.amountPaid))
        : Math.max(0, roundMoney(invoice.grandTotal - invoice.creditDue));
    const paidLabel =
      paidNow > 0 && invoice.paidNowMethod
        ? `Paid Now (${formatPaymentMethodLabel(invoice.paidNowMethod)})`
        : 'Paid Now';
    lines.push(`${paidLabel}: ${formatPlainInr(paidNow)}`);
    lines.push(`*Added to Khata (Due): ${formatPlainInr(invoice.creditDue)}*`);
    if (typeof invoice.khataBalanceAfter === 'number') {
      lines.push(`*Total Pending Khata: ${formatPlainInr(invoice.khataBalanceAfter)}*`);
    }
  }

  if (summary.totalSavings > 0) {
    lines.push(`🎉 You Saved: ${formatPlainInr(summary.totalSavings)} today!`);
  }

  // Optional Hosted PDF Bill Link
  const pdfUrl = options.pdfUrl?.trim();
  if (pdfUrl) {
    lines.push('');
    lines.push('📄 *View / Download Official PDF Bill:*');
    lines.push(pdfUrl);
  }

  // Warm Closing Thank-You
  lines.push('');
  lines.push('We truly appreciate your visit and look forward to serving you again soon! 😊');
  lines.push(`— Team ${shopName}`);

  return lines.join('\n');
}

/**
 * Concise personalized greeting caption used alongside native PDF file sharing (`navigator.share`).
 */
export function formatShortGreetingCaption(
  invoice: Invoice,
  settings: ShopSettings
): string {
  const shopName = settings.shopName.trim() || 'MallScan POS';
  const greetingName = resolveCustomerGreetingName(invoice);
  const grandTotal = formatPlainInr(invoice.grandTotal);
  return `🙏 Namaste ${greetingName}! Please find your official PDF bill (${invoice.invoiceId}) of ${grandTotal} from ${shopName} attached. Thank you for shopping with us! 😊`;
}
