import { jsPDF } from 'jspdf';
import type { CartSummary, Invoice, ShopSettings } from '../types/pos';
import { formatIndianMobileDisplay } from './posScannerLogic';
import {
  formatIstDateTime,
  formatPaymentMethodLabel,
  formatRsForPdf,
} from './checkoutUtils';

const PAPER_WIDTH_MM = 80;
const MARGIN_X = 4.5;
const CONTENT_WIDTH = PAPER_WIDTH_MM - MARGIN_X * 2;
const DASHED_RULE = '----------------------------------------';

function sanitizeAscii(text: string): string {
  // Replace common typographic punctuation and any stray ₹ with safe ASCII for jsPDF core fonts
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—−]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/·/g, '|');
}

function estimateThermalHeightMm(
  invoice: Invoice,
  settings: ShopSettings,
  summary: CartSummary
): number {
  let height = 64; // Shop header + metadata + grand total + footer baseline
  if (settings.address.trim()) {
    height += Math.ceil(settings.address.trim().length / 34) * 4;
  }
  if (settings.enableGst && settings.gstin.trim()) {
    height += 4.5;
  }
  for (const item of invoice.items) {
    const labelLen = item.name.length + (item.packSize ? item.packSize.length + 3 : 0);
    height += Math.max(1, Math.ceil(labelLen / 30)) * 3.8 + 4.5;
    if (item.discountAmount > 0) {
      height += 3.8;
    }
  }
  if (summary.discountTotal > 0) {
    height += 5;
  }
  if (settings.enableGst && summary.gstSlabs.length > 0) {
    height += 12 + summary.gstSlabs.length * 4.2;
  }
  if (summary.totalSavings > 0) {
    height += 9;
  }
  if (typeof invoice.creditDue === 'number' && invoice.creditDue > 0) {
    height += 18;
  }
  return Math.max(115, Math.ceil(height + 14));
}

/**
 * Builds an 80mm thermal-style jsPDF document for the given invoice.
 * Strictly uses ASCII `Rs.` formatting (never Unicode `₹`) so core jsPDF fonts render cleanly.
 */
export function buildInvoicePdfDocument(
  invoice: Invoice,
  settings: ShopSettings,
  summary: CartSummary
): jsPDF {
  const estimatedHeight = estimateThermalHeightMm(invoice, settings, summary);

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [PAPER_WIDTH_MM, estimatedHeight],
    compress: false,
  });

  const centerX = PAPER_WIDTH_MM / 2;
  const rightX = PAPER_WIDTH_MM - MARGIN_X;
  let y = 7;

  const drawDashedDivider = () => {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    doc.text(DASHED_RULE, centerX, y, { align: 'center' });
    y += 3.8;
  };

  const drawKeyValue = (label: string, value: string, bold = false, fontSize = 8) => {
    doc.setFont('courier', bold ? 'bold' : 'normal');
    doc.setFontSize(fontSize);
    doc.text(sanitizeAscii(label), MARGIN_X, y);
    doc.text(sanitizeAscii(value), rightX, y, { align: 'right' });
    y += fontSize >= 10 ? 5.2 : 4.1;
  };

  // 1. Shop Header
  doc.setFont('courier', 'bold');
  doc.setFontSize(11);
  const shopNameLines = doc.splitTextToSize(
    sanitizeAscii(settings.shopName.trim() || 'MallScan Store'),
    CONTENT_WIDTH
  ) as string[];
  doc.text(shopNameLines, centerX, y, { align: 'center' });
  y += shopNameLines.length * 4.6;

  doc.setFont('courier', 'normal');
  doc.setFontSize(7.5);
  if (settings.address.trim()) {
    const addrLines = doc.splitTextToSize(
      sanitizeAscii(settings.address.trim()),
      CONTENT_WIDTH
    ) as string[];
    doc.text(addrLines, centerX, y, { align: 'center' });
    y += addrLines.length * 3.5;
  }

  if (settings.phone.trim()) {
    doc.text(sanitizeAscii(`Ph: +91 ${settings.phone.trim()}`), centerX, y, {
      align: 'center',
    });
    y += 3.6;
  }

  if (settings.enableGst && settings.gstin.trim()) {
    doc.setFont('courier', 'bold');
    doc.text(sanitizeAscii(`GSTIN: ${settings.gstin.trim().toUpperCase()}`), centerX, y, {
      align: 'center',
    });
    y += 3.8;
  }

  y += 0.8;
  drawDashedDivider();

  // 2. Document Title & Invoice Metadata
  doc.setFont('courier', 'bold');
  doc.setFontSize(8.5);
  doc.text(settings.enableGst ? 'TAX INVOICE' : 'RETAIL BILL / RECEIPT', centerX, y, {
    align: 'center',
  });
  y += 4.2;

  drawKeyValue('Bill No:', invoice.invoiceId, true, 8);
  drawKeyValue('Date:', formatIstDateTime(invoice.timestamp), false, 7.2);

  const customerLabel = invoice.customerMobile
    ? formatIndianMobileDisplay(invoice.customerMobile)
    : 'Walk-in Guest';
  drawKeyValue('Customer:', customerLabel, false, 7.5);
  if (invoice.customerName?.trim()) {
    drawKeyValue('Name:', invoice.customerName.trim().slice(0, 26), false, 7.5);
  }
  drawKeyValue(
    'Payment:',
    formatPaymentMethodLabel(invoice.paymentMethod).toUpperCase(),
    true,
    7.5
  );

  drawDashedDivider();

  // 3. Itemized Table Header
  doc.setFont('courier', 'bold');
  doc.setFontSize(7.5);
  doc.text('ITEM / QTY x RATE', MARGIN_X, y);
  doc.text('AMOUNT', rightX, y, { align: 'right' });
  y += 3.8;
  drawDashedDivider();

  // 4. Itemized Rows
  for (const item of invoice.items) {
    const title = item.packSize ? `${item.name} (${item.packSize})` : item.name;
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.8);
    const titleLines = doc.splitTextToSize(sanitizeAscii(title), CONTENT_WIDTH) as string[];
    doc.text(titleLines, MARGIN_X, y);
    y += titleLines.length * 3.5;

    doc.setFont('courier', 'normal');
    doc.setFontSize(7.5);
    const qtyRate = `${item.quantity} x ${formatRsForPdf(item.unitPrice)}${
      settings.enableGst ? ` (${item.gstRate}% GST)` : ''
    }`;
    doc.text(sanitizeAscii(qtyRate), MARGIN_X, y);
    doc.text(formatRsForPdf(item.lineTotal), rightX, y, { align: 'right' });
    y += 3.8;

    if (item.discountAmount > 0) {
      doc.setFontSize(7);
      doc.text(`  Item Disc: -${formatRsForPdf(item.discountAmount)}`, MARGIN_X, y);
      y += 3.4;
    }
    y += 0.6;
  }

  drawDashedDivider();

  // 5. Totals Block
  drawKeyValue(
    `Subtotal (${summary.totalUnits} ${summary.totalUnits === 1 ? 'unit' : 'units'})`,
    formatRsForPdf(summary.subtotal),
    false,
    8
  );

  if (summary.discountTotal > 0) {
    drawKeyValue('Total Discount', `-${formatRsForPdf(summary.discountTotal)}`, false, 8);
  }

  if (settings.enableGst) {
    drawKeyValue('Included GST (CGST+SGST)', formatRsForPdf(summary.taxTotal), false, 7.5);
  } else {
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.2);
    doc.text('GST Off - Simple Retail Bill', MARGIN_X, y);
    y += 3.8;
  }

  drawDashedDivider();
  drawKeyValue('GRAND TOTAL', formatRsForPdf(summary.grandTotal), true, 10);
  if (typeof invoice.creditDue === 'number' && invoice.creditDue > 0) {
    const paidNow =
      typeof invoice.amountPaid === 'number'
        ? Math.max(0, invoice.amountPaid)
        : Math.max(0, invoice.grandTotal - invoice.creditDue);
    const paidLabel =
      paidNow > 0 && invoice.paidNowMethod
        ? `Paid Now (${formatPaymentMethodLabel(invoice.paidNowMethod)})`
        : 'Paid Now';
    drawKeyValue(paidLabel, formatRsForPdf(paidNow), false, 7.8);
    drawKeyValue('Added to Khata (Due)', formatRsForPdf(invoice.creditDue), true, 8);
    if (typeof invoice.khataBalanceAfter === 'number') {
      drawKeyValue(
        'Total Pending Khata',
        formatRsForPdf(invoice.khataBalanceAfter),
        true,
        8
      );
    }
  }
  drawDashedDivider();

  // 6. GST Slab Breakup (only when GST enabled and slabs present)
  if (settings.enableGst && summary.gstSlabs.length > 0) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.text('GST BREAKUP (INCLUSIVE)', MARGIN_X, y);
    y += 3.8;

    doc.setFontSize(6.8);
    doc.text('SLAB', MARGIN_X, y);
    doc.text('TAXABLE', MARGIN_X + 26, y, { align: 'right' });
    doc.text('CGST', MARGIN_X + 48, y, { align: 'right' });
    doc.text('SGST', rightX, y, { align: 'right' });
    y += 3.4;

    doc.setFont('courier', 'normal');
    for (const slab of summary.gstSlabs) {
      doc.text(`${slab.rate}%`, MARGIN_X, y);
      doc.text(formatRsForPdf(slab.taxableValue), MARGIN_X + 26, y, { align: 'right' });
      doc.text(formatRsForPdf(slab.cgst), MARGIN_X + 48, y, { align: 'right' });
      doc.text(formatRsForPdf(slab.sgst), rightX, y, { align: 'right' });
      y += 3.5;
    }
    y += 0.6;
    drawDashedDivider();
  }

  // 7. Customer Savings Callout
  if (summary.totalSavings > 0) {
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.2);
    doc.text(
      `TOTAL SAVINGS: ${formatRsForPdf(summary.totalSavings)}`,
      centerX,
      y,
      { align: 'center' }
    );
    y += 4.6;
    drawDashedDivider();
  }

  // 8. Footer
  doc.setFont('courier', 'bold');
  doc.setFontSize(8);
  doc.text('Thank you for shopping with us!', centerX, y, { align: 'center' });
  y += 4;
  doc.setFont('courier', 'normal');
  doc.setFontSize(7);
  doc.text('Computer generated receipt - No signature needed', centerX, y, {
    align: 'center',
  });

  return doc;
}

export interface InvoicePdfAsset {
  blob: Blob;
  file: File;
  base64: string;
  filename: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/**
 * Generates an 80mm thermal PDF receipt asset containing Blob, File, pure base64 (no data-URI prefix),
 * and filename for server upload, native mobile file sharing, and webhook PDF attachments.
 */
export function generateInvoicePdfAsset(
  invoice: Invoice,
  settings: ShopSettings,
  summary: CartSummary
): InvoicePdfAsset {
  const doc = buildInvoicePdfDocument(invoice, settings, summary);
  const safeFilename = `${invoice.invoiceId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const file = new File([blob], safeFilename, { type: 'application/pdf' });
  const base64 = bytesToBase64(bytes);

  return {
    blob,
    file,
    base64,
    filename: safeFilename,
  };
}

/**
 * Generates and downloads an 80mm thermal-style receipt PDF named `${invoice.invoiceId}.pdf`.
 */
export function downloadInvoicePdf(
  invoice: Invoice,
  settings: ShopSettings,
  summary: CartSummary
): void {
  const doc = buildInvoicePdfDocument(invoice, settings, summary);
  const safeFilename = `${invoice.invoiceId.replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  doc.save(safeFilename);
}

