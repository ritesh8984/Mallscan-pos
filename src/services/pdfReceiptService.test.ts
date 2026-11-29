import test from 'node:test';
import assert from 'node:assert/strict';
import type { CartItem, Invoice, ShopSettings } from '../types/pos';
import { calculateCartSummary } from './billingEngine';
import {
  buildInvoicePdfDocument,
  generateInvoicePdfAsset,
} from './pdfReceiptService';

const SAMPLE_SETTINGS: ShopSettings = {
  shopName: 'SmartMart Superstore',
  address: '42 MG Road, Indiranagar, Bengaluru 560038',
  phone: '9876500001',
  gstin: '29ABCDE1234F1Z5',
  enableGst: true,
  upiId: 'smartmart@upi',
  invoicePrefix: 'INV-2026-',
  nextInvoiceNumber: 2,
  deliveryMode: 'whatsapp_instant',
  autoSendOnCheckout: true,
  webhookUrl: '',
  webhookApiKey: '',
};

const SAMPLE_ITEMS: CartItem[] = [
  {
    barcode: '8901262010025',
    name: 'Amul Pasteurised Butter',
    packSize: '100g',
    unitPrice: 58,
    mrp: 60,
    gstRate: 12,
    quantity: 2,
    discountAmount: 0,
    lineTotal: 116,
  },
  {
    barcode: '8901719110018',
    name: 'Parle-G Gold Biscuits',
    packSize: '250g',
    unitPrice: 25,
    mrp: 25,
    gstRate: 18,
    quantity: 1,
    discountAmount: 2,
    lineTotal: 23,
  },
];

test('buildInvoicePdfDocument renders thermal PDF with Rs. formatting and zero Unicode Rupee glyphs', () => {
  const summary = calculateCartSummary(SAMPLE_ITEMS, { type: 'flat', value: 0 }, true);
  const invoice: Invoice = {
    invoiceId: 'INV-2026-0001',
    timestamp: '2026-11-28T15:00:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Ramesh Sharma',
    items: SAMPLE_ITEMS,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: summary.taxTotal,
    grandTotal: summary.grandTotal,
    paymentMethod: 'upi',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'pending',
  };

  const doc = buildInvoicePdfDocument(invoice, SAMPLE_SETTINGS, summary);
  const rawPdf = doc.output('datauristring');
  const decoded = Buffer.from(rawPdf.split(',')[1] ?? '', 'base64').toString('latin1');

  assert.equal(decoded.includes('SmartMart Superstore'), true);
  assert.equal(decoded.includes('INV-2026-0001'), true);
  assert.equal(decoded.includes('GSTIN: 29ABCDE1234F1Z5'), true);
  assert.equal(decoded.includes('Rs. 139.00'), true);
  assert.equal(decoded.includes('GST BREAKUP'), true);
  assert.equal(decoded.includes('TOTAL SAVINGS: Rs. 6.00'), true);
  assert.equal(decoded.includes('₹'), false);
});

test('buildInvoicePdfDocument omits GSTIN and GST breakup cleanly when enableGst is false', () => {
  const nonGstSettings: ShopSettings = { ...SAMPLE_SETTINGS, enableGst: false };
  const summary = calculateCartSummary(SAMPLE_ITEMS, { type: 'flat', value: 0 }, false);
  const invoice: Invoice = {
    invoiceId: 'INV-2026-0002',
    timestamp: '2026-11-28T15:00:00.000Z',
    customerMobile: '',
    items: SAMPLE_ITEMS,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: 0,
    grandTotal: summary.grandTotal,
    paymentMethod: 'cash',
    deliveryMode: 'sms_instant',
    deliveryStatus: 'pending',
  };

  const doc = buildInvoicePdfDocument(invoice, nonGstSettings, summary);
  const rawPdf = doc.output('datauristring');
  const decoded = Buffer.from(rawPdf.split(',')[1] ?? '', 'base64').toString('latin1');

  assert.equal(decoded.includes('Walk-in Guest'), true);
  assert.equal(decoded.includes('RETAIL BILL / RECEIPT'), true);
  assert.equal(decoded.includes('GSTIN:'), false);
  assert.equal(decoded.includes('GST BREAKUP'), false);
  assert.equal(decoded.includes('Rs. 139.00'), true);
});

test('generateInvoicePdfAsset returns Blob, File, filename, and pure %PDF- base64', () => {
  const summary = calculateCartSummary(SAMPLE_ITEMS, { type: 'flat', value: 0 }, true);
  const invoice: Invoice = {
    invoiceId: 'INV-2026-0009',
    timestamp: '2026-11-28T15:00:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Ramesh Sharma',
    items: SAMPLE_ITEMS,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: summary.taxTotal,
    grandTotal: summary.grandTotal,
    paymentMethod: 'upi',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'pending',
  };

  const asset = generateInvoicePdfAsset(invoice, SAMPLE_SETTINGS, summary);
  assert.equal(asset.filename, 'INV-2026-0009.pdf');
  assert.equal(asset.blob.type, 'application/pdf');
  assert.ok(asset.blob.size > 500);
  assert.equal(asset.file.name, 'INV-2026-0009.pdf');
  assert.equal(asset.file.type, 'application/pdf');
  assert.equal(asset.base64.startsWith('data:'), false);
  const magic = Buffer.from(asset.base64, 'base64').subarray(0, 5).toString('ascii');
  assert.equal(magic, '%PDF-');
});

test('buildInvoicePdfDocument renders Paid Now, Added to Khata, and Total Pending Khata in ASCII Rs.', () => {
  const summary = calculateCartSummary(SAMPLE_ITEMS, { type: 'flat', value: 0 }, true);
  const invoice: Invoice = {
    invoiceId: 'INV-2026-0010',
    timestamp: '2026-11-28T15:00:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Ramesh Sharma',
    items: SAMPLE_ITEMS,
    subtotal: summary.subtotal,
    discountTotal: summary.discountTotal,
    taxTotal: summary.taxTotal,
    grandTotal: summary.grandTotal,
    paymentMethod: 'khata',
    amountPaid: 39,
    creditDue: 100,
    paidNowMethod: 'cash',
    khataBalanceAfter: 250,
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'pending',
  };

  const doc = buildInvoicePdfDocument(invoice, SAMPLE_SETTINGS, summary);
  const rawPdf = doc.output('datauristring');
  const decoded = Buffer.from(rawPdf.split(',')[1] ?? '', 'base64').toString('latin1');

  assert.equal(decoded.includes('Paid Now \\(Cash\\)'), true);
  assert.equal(decoded.includes('Rs. 39.00'), true);
  assert.equal(decoded.includes('Added to Khata \\(Due\\)'), true);
  assert.equal(decoded.includes('Rs. 100.00'), true);
  assert.equal(decoded.includes('Total Pending Khata'), true);
  assert.equal(decoded.includes('Rs. 250.00'), true);
  assert.equal(decoded.includes('₹'), false);
});


