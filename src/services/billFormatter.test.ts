import test from 'node:test';
import assert from 'node:assert/strict';
import type { Invoice, ShopSettings } from '../types/pos';
import {
  formatBillForMessaging,
  formatShortGreetingCaption,
  reconstructCartSummaryFromInvoice,
} from './billFormatter';
import { createDefaultShopSettings } from './storageRepo';

function makeSampleInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    invoiceId: 'INV-2026-0001',
    timestamp: '2026-03-15T10:30:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Aarav Sharma',
    items: [
      {
        barcode: '8901719110016',
        name: 'Parle-G Gold Biscuits',
        packSize: '100g',
        unitPrice: 10,
        mrp: 10,
        gstRate: 18,
        quantity: 2,
        discountAmount: 0,
        lineTotal: 20,
      },
      {
        barcode: '8901764012270',
        name: 'Coca-Cola Soft Drink',
        packSize: '750ml',
        unitPrice: 40,
        mrp: 45,
        gstRate: 18,
        quantity: 1,
        discountAmount: 5,
        lineTotal: 35,
      },
    ],
    subtotal: 60,
    discountTotal: 5,
    taxTotal: 8.39,
    grandTotal: 55,
    paymentMethod: 'upi',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'pending',
    ...overrides,
  };
}

test('formatBillForMessaging renders personalized Namaste greeting, itemized bill, hosted PDF link, savings, and warm closing', () => {
  const settings: ShopSettings = {
    ...createDefaultShopSettings(),
    gstin: '29ABCDE1234F1Z5',
    enableGst: true,
  };
  const invoice = makeSampleInvoice();
  const pdfUrl = 'https://shop.example.com/api/receipts/INV-2026-0001/abcdef1234567890abcdef1234567890.pdf';
  const text = formatBillForMessaging(invoice, settings, { pdfUrl });

  assert.match(text, /🙏 Namaste Aarav Sharma!/);
  assert.match(text, /Thank you for shopping at \*SmartMart Superstore\*! Here is your digital bill:/);
  assert.match(text, /GSTIN: 29ABCDE1234F1Z5/);
  assert.match(text, /Bill No: INV-2026-0001/);
  assert.match(text, /Payment: UPI/);
  assert.match(text, /1\. Parle-G Gold Biscuits \(100g\) — 2 x ₹10\.00 = ₹20\.00/);
  assert.match(text, /2\. Coca-Cola Soft Drink \(750ml\) — 1 x ₹40\.00 = ₹35\.00/);
  assert.match(text, /Discount: -₹5\.00/);
  assert.match(text, /Included GST: ₹8\.39 \(CGST ₹4\.20 \+ SGST ₹4\.19\)/);
  assert.match(text, /\*GRAND TOTAL: ₹55\.00\*/);
  assert.match(text, /🎉 You Saved: ₹10\.00 today!/);
  assert.match(text, /📄 \*View \/ Download Official PDF Bill:\*/);
  assert.ok(text.includes(pdfUrl));
  assert.match(text, /We truly appreciate your visit and look forward to serving you again soon! 😊/);
  assert.match(text, /— Team SmartMart Superstore/);
});

test('formatBillForMessaging falls back to Valued Customer and omits GST/PDF link when absent', () => {
  const settings: ShopSettings = {
    ...createDefaultShopSettings(),
    gstin: '29ABCDE1234F1Z5',
    enableGst: false,
  };
  const invoice = makeSampleInvoice({
    customerName: undefined,
    taxTotal: 0,
    discountTotal: 0,
    grandTotal: 60,
  });
  const text = formatBillForMessaging(invoice, settings);

  assert.match(text, /🙏 Namaste Valued Customer!/);
  assert.equal(text.includes('GSTIN:'), false);
  assert.equal(text.includes('Included GST:'), false);
  assert.equal(text.includes('Official PDF Bill'), false);
  assert.match(text, /\*GRAND TOTAL: ₹60\.00\*/);
});

test('formatShortGreetingCaption creates compact native-share PDF caption', () => {
  const settings = createDefaultShopSettings();
  const invoice = makeSampleInvoice();
  const caption = formatShortGreetingCaption(invoice, settings);

  assert.equal(
    caption,
    '🙏 Namaste Aarav Sharma! Please find your official PDF bill (INV-2026-0001) of ₹55.00 from SmartMart Superstore attached. Thank you for shopping with us! 😊'
  );
});

test('reconstructCartSummaryFromInvoice recovers bill-level discount accurately', () => {
  const invoice = makeSampleInvoice({
    subtotal: 60,
    discountTotal: 15,
    grandTotal: 45,
    taxTotal: 6.86,
  });
  const summary = reconstructCartSummaryFromInvoice(invoice, true);
  assert.equal(summary.totalUnits, 3);
  assert.equal(summary.itemDiscountTotal, 5);
  assert.equal(summary.billDiscountAmount, 10);
  assert.equal(summary.grandTotal, 45);
  assert.equal(summary.totalSavings, 20);
});

test('formatBillForMessaging includes Paid Now, Added to Khata, and Total Pending Khata on credit bills', () => {
  const settings = createDefaultShopSettings();
  const invoice = makeSampleInvoice({
    paymentMethod: 'khata',
    amountPaid: 15,
    creditDue: 40,
    paidNowMethod: 'cash',
    khataBalanceAfter: 140,
  });

  const text = formatBillForMessaging(invoice, settings);
  assert.match(text, /Payment: KHATA/);
  assert.match(text, /Paid Now \(Cash\): ₹15\.00/);
  assert.match(text, /\*Added to Khata \(Due\): ₹40\.00\*/);
  assert.match(text, /\*Total Pending Khata: ₹140\.00\*/);
});

