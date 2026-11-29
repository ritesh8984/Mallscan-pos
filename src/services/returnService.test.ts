import test from 'node:test';
import assert from 'node:assert/strict';
import type { Invoice, Product } from '../types/pos';
import { LocalStorageRepository, type StorageLike } from './storageRepo';
import {
  calculateInvoiceReturnPreview,
  formatRefundWhatsAppMessage,
  getReturnableItems,
  processInvoiceReturn,
  shouldDefaultUnrestocked,
} from './returnService';

function createMockStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
    removeItem: (key) => {
      map.delete(key);
    },
  };
}

function makeSampleInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    invoiceId: 'INV-2026-0001',
    timestamp: '2026-03-15T10:00:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Ramesh Sharma',
    items: [
      {
        barcode: '8901719110016',
        name: 'Parle-G Gold Biscuits',
        unitPrice: 10,
        mrp: 10,
        gstRate: 18,
        quantity: 2,
        discountAmount: 0,
        lineTotal: 20,
      },
      {
        barcode: '8901262010016',
        name: 'Amul Pasteurised Butter',
        unitPrice: 60,
        mrp: 60,
        gstRate: 12,
        quantity: 1,
        discountAmount: 0,
        lineTotal: 60,
      },
    ],
    subtotal: 80,
    discountTotal: 10, // ₹10 bill-level discount applied -> paid ₹70 total
    taxTotal: 9.2,
    grandTotal: 70,
    paymentMethod: 'upi',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'opened',
    ...overrides,
  };
}

test('shouldDefaultUnrestocked flags Damaged / Defective and Expired reasons', () => {
  assert.equal(shouldDefaultUnrestocked('Damaged / Defective'), true);
  assert.equal(shouldDefaultUnrestocked('Expired'), true);
  assert.equal(shouldDefaultUnrestocked('Customer Changed Mind'), false);
  assert.equal(shouldDefaultUnrestocked('Wrong Item'), false);
  assert.equal(shouldDefaultUnrestocked('Other'), false);
});

test('pro-rata return math accounts for bill-level discounts and never exceeds paid total', () => {
  const invoice = makeSampleInvoice();
  // Net items sum = 80 (Parle-G 20 + Amul 60), paid grandTotal = 70 (87.5%)
  // Parle-G effective paid total = 17.50 (8.75 each), Amul effective paid total = 52.50
  const returnables = getReturnableItems(invoice);
  assert.equal(returnables[0].lineEffectivePaidTotal, 17.5);
  assert.equal(returnables[1].lineEffectivePaidTotal, 52.5);

  const partial = calculateInvoiceReturnPreview(invoice, [
    { barcode: '8901719110016', qty: 1, restocked: true },
  ]);
  assert.equal(partial.totalRefund, 8.75);
  assert.equal(partial.resultingStatus, 'partial');
  assert.equal(partial.restockedUnits, 1);

  const full = calculateInvoiceReturnPreview(invoice, [
    { barcode: '8901719110016', qty: 2, restocked: true },
    { barcode: '8901262010016', qty: 1, restocked: false },
  ]);
  assert.equal(full.totalRefund, 70);
  assert.equal(full.resultingStatus, 'full');
  assert.equal(full.restockedUnits, 2);
});

test('processInvoiceReturn restocks inventory, updates invoice & customer totalSpent, and blocks over-return', () => {
  const repo = new LocalStorageRepository(createMockStorage());
  const parleBefore = repo.getProductByBarcode('8901719110016') as Product;
  const initialParleStock = parleBefore.stockQty;

  repo.saveCustomer({
    mobile: '9876543210',
    name: 'Ramesh Sharma',
    totalVisits: 2,
    totalSpent: 70,
    lastVisit: '2026-03-15T10:00:00.000Z',
  });

  const invoice = makeSampleInvoice();
  repo.saveInvoice(invoice);

  // Step 1: Partial return of 1 Parle-G with restock=true
  const res1 = processInvoiceReturn({
    invoice,
    returnLines: [{ barcode: '8901719110016', qty: 1, restocked: true }],
    refundMethod: 'cash',
    reason: 'Customer Changed Mind',
    repo,
    now: new Date('2026-03-15T11:00:00.000Z'),
  });

  assert.equal(res1.returnRecord.returnId, 'RET-INV-2026-0001-1');
  assert.equal(res1.returnRecord.totalRefund, 8.75);
  assert.equal(res1.updatedInvoice.returnStatus, 'partial');
  assert.equal(res1.updatedInvoice.refundedTotal, 8.75);
  assert.equal(repo.getProductByBarcode('8901719110016')?.stockQty, initialParleStock + 1);
  assert.equal(repo.getCustomer('9876543210')?.totalSpent, 61.25);

  // Over-return should throw cleanly
  assert.throws(
    () =>
      processInvoiceReturn({
        invoice: res1.updatedInvoice,
        returnLines: [{ barcode: '8901719110016', qty: 2, restocked: true }],
        refundMethod: 'cash',
        reason: 'Wrong Item',
        repo,
      }),
    /only 1 remaining/
  );

  // Step 2: Return all remaining items (1 Parle-G not restocked, 1 Amul Butter not restocked)
  const amulBefore = repo.getProductByBarcode('8901262010016') as Product;
  const res2 = processInvoiceReturn({
    invoice: res1.updatedInvoice,
    returnLines: [
      { barcode: '8901719110016', qty: 1, restocked: false },
      { barcode: '8901262010016', qty: 1, restocked: false },
    ],
    refundMethod: 'upi',
    reason: 'Damaged / Defective',
    repo,
    now: new Date('2026-03-15T11:30:00.000Z'),
  });

  assert.equal(res2.returnRecord.returnId, 'RET-INV-2026-0001-2');
  assert.equal(res2.returnRecord.totalRefund, 61.25);
  assert.equal(res2.updatedInvoice.returnStatus, 'full');
  assert.equal(res2.updatedInvoice.refundedTotal, 70);
  assert.equal(res2.updatedInvoice.returns?.length, 2);
  // Neither item was restocked in Step 2
  assert.equal(repo.getProductByBarcode('8901719110016')?.stockQty, initialParleStock + 1);
  assert.equal(repo.getProductByBarcode('8901262010016')?.stockQty, amulBefore.stockQty);
  assert.equal(repo.getCustomer('9876543210')?.totalSpent, 0);

  // Further returns on fully refunded invoice must throw
  assert.throws(
    () =>
      processInvoiceReturn({
        invoice: res2.updatedInvoice,
        returnLines: [{ barcode: '8901719110016', qty: 1, restocked: true }],
        refundMethod: 'cash',
        reason: 'Other',
        repo,
      }),
    /fully refunded/
  );

  // Format WhatsApp refund note
  const note = formatRefundWhatsAppMessage(
    res2.updatedInvoice,
    res2.returnRecord,
    repo.getSettings()
  );
  assert.ok(note.includes('RET-INV-2026-0001-2'));
  assert.ok(note.includes('INV-2026-0001'));
  assert.ok(note.includes('₹61.25'));
});
