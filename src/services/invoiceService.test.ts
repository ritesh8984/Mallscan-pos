import test from 'node:test';
import assert from 'node:assert/strict';
import type { CartItem } from '../types/pos';
import { LocalStorageRepository, type StorageLike } from './storageRepo';
import { finalizeCheckout, formatInvoiceId } from './invoiceService';

class InMemoryStorage implements StorageLike {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

test('formatInvoiceId zero-pads sequential numbers cleanly', () => {
  assert.equal(formatInvoiceId('INV-2026-', 1), 'INV-2026-0001');
  assert.equal(formatInvoiceId('INV-2026-', 42), 'INV-2026-0042');
  assert.equal(formatInvoiceId('BILL-', 12345), 'BILL-12345');
});

test('finalizeCheckout generates sequential invoice, deducts stock with 0 clamp, and updates customer stats', () => {
  const repo = new LocalStorageRepository(new InMemoryStorage());
  const settings = repo.getSettings();

  // Pick Parle-G (stock > 0) and Lifebuoy (0 stock) from seeded catalog
  const parle = repo.getProductByBarcode('8901719110016');
  const lifebuoy = repo.getProductByBarcode('8901030865213');
  assert.ok(parle);
  assert.ok(lifebuoy);
  const initialParleStock = parle.stockQty;

  const cartItems: CartItem[] = [
    {
      barcode: parle.barcode,
      name: parle.name,
      packSize: parle.packSize,
      unitPrice: parle.price,
      mrp: parle.mrp,
      gstRate: parle.gstRate,
      quantity: 3,
      discountAmount: 5,
      lineTotal: parle.price * 3 - 5,
    },
    {
      barcode: lifebuoy.barcode,
      name: lifebuoy.name,
      packSize: lifebuoy.packSize,
      unitPrice: lifebuoy.price,
      mrp: lifebuoy.mrp,
      gstRate: lifebuoy.gstRate,
      quantity: 2,
      discountAmount: 0,
      lineTotal: lifebuoy.price * 2,
    },
  ];

  const fixedTimestamp = '2026-11-28T10:30:00.000Z';
  const result1 = finalizeCheckout({
    customer: { mobile: '9876543210', name: 'Ramesh Sharma', isGuest: false },
    items: cartItems,
    billDiscount: { type: 'flat', value: 10 },
    paymentMethod: 'upi',
    settings,
    repo,
    timestamp: fixedTimestamp,
  });

  // 1. Sequential ID & incremented counter
  assert.equal(result1.invoice.invoiceId, 'INV-2026-0001');
  assert.equal(result1.updatedSettings.nextInvoiceNumber, 2);
  assert.equal(repo.getSettings().nextInvoiceNumber, 2);
  assert.equal(result1.invoice.deliveryStatus, 'pending');
  assert.equal(result1.invoice.deliveryMode, settings.deliveryMode);
  assert.equal(result1.invoice.paymentMethod, 'upi');

  // 2. Invoice persisted cleanly
  const storedInvoice = repo.getInvoice('INV-2026-0001');
  assert.ok(storedInvoice);
  assert.equal(storedInvoice.grandTotal, result1.summary.grandTotal);
  assert.equal(storedInvoice.discountTotal, 15); // 5 item + 10 bill

  // 3. Stock deducted cleanly (and out-of-stock item stays clamped at 0)
  assert.equal(repo.getProductByBarcode(parle.barcode)?.stockQty, initialParleStock - 3);
  assert.equal(repo.getProductByBarcode(lifebuoy.barcode)?.stockQty, 0);

  // 4. Customer visit count & totalSpent updated
  const customer = repo.getCustomer('9876543210');
  assert.ok(customer);
  assert.equal(customer.name, 'Ramesh Sharma');
  assert.equal(customer.totalVisits, 1);
  assert.equal(customer.totalSpent, result1.summary.grandTotal);
  assert.equal(customer.lastVisit, fixedTimestamp);

  // 5. Second checkout as Walk-in Guest increments invoice sequence to 0002 and does not create a guest customer record
  const result2 = finalizeCheckout({
    customer: { mobile: '', isGuest: true },
    items: [cartItems[0]],
    paymentMethod: 'cash',
    settings: result1.updatedSettings,
    repo,
  });
  assert.equal(result2.invoice.invoiceId, 'INV-2026-0002');
  assert.equal(result2.invoice.customerMobile, '');
  assert.equal(repo.listCustomers().length, 1);
});

test('finalizeCheckout rejects empty carts safely', () => {
  const repo = new LocalStorageRepository(new InMemoryStorage());
  assert.throws(() => {
    finalizeCheckout({
      customer: { mobile: '9876543210' },
      items: [],
      paymentMethod: 'cash',
      settings: repo.getSettings(),
      repo,
    });
  }, /empty cart/i);
});

test('finalizeCheckout supports Khata split payment, logs credit_sale, and preserves creditBalance on later cash bills', () => {
  const repo = new LocalStorageRepository(new InMemoryStorage());
  const parle = repo.getProductByBarcode('8901719110016');
  assert.ok(parle);

  const item: CartItem = {
    barcode: parle.barcode,
    name: parle.name,
    packSize: parle.packSize,
    unitPrice: 50,
    mrp: 50,
    gstRate: 18,
    quantity: 2,
    discountAmount: 0,
    lineTotal: 100,
  };

  // Split checkout: ₹100 bill, ₹30 paid now via Cash, ₹70 added to Khata
  const khataResult = finalizeCheckout({
    customer: { mobile: '9876543210', name: 'Ramesh', isGuest: false },
    items: [item],
    paymentMethod: 'khata',
    amountPaid: 30,
    paidNowMethod: 'cash',
    khataNote: 'Pay by Saturday',
    settings: repo.getSettings(),
    repo,
  });

  assert.equal(khataResult.invoice.paymentMethod, 'khata');
  assert.equal(khataResult.invoice.amountPaid, 30);
  assert.equal(khataResult.invoice.creditDue, 70);
  assert.equal(khataResult.invoice.paidNowMethod, 'cash');
  assert.equal(khataResult.invoice.khataBalanceAfter, 70);
  assert.equal(repo.getCustomer('9876543210')?.creditBalance, 70);

  const ledger = repo.getKhataTransactions('9876543210');
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].type, 'credit_sale');
  assert.equal(ledger[0].amount, 70);
  assert.equal(ledger[0].invoiceId, khataResult.invoice.invoiceId);
  assert.equal(ledger[0].note, 'Pay by Saturday');

  // Subsequent regular UPI bill must preserve the existing ₹70 creditBalance
  const upiResult = finalizeCheckout({
    customer: { mobile: '9876543210', name: 'Ramesh', isGuest: false },
    items: [item],
    paymentMethod: 'upi',
    settings: khataResult.updatedSettings,
    repo,
  });
  assert.equal(upiResult.invoice.paymentMethod, 'upi');
  assert.equal(repo.getCustomer('9876543210')?.creditBalance, 70);
  assert.equal(repo.getCustomer('9876543210')?.totalVisits, 2);

  // Rejects Walk-in Guest Khata checkout without valid +91 mobile
  assert.throws(() => {
    finalizeCheckout({
      customer: { mobile: '', isGuest: true },
      items: [item],
      paymentMethod: 'khata',
      amountPaid: 0,
      settings: upiResult.updatedSettings,
      repo,
    });
  }, /mobile number/i);
});

