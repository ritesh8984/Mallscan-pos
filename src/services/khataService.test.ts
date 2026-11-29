import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultShopSettings,
  LocalStorageRepository,
  type StorageLike,
} from './storageRepo';
import {
  addCreditToKhata,
  buildKhataPaymentReceiptWhatsAppUrl,
  buildKhataReminderWhatsAppUrl,
  computeKhataKpis,
  recordKhataPayment,
  serializeKhataToCsv,
} from './khataService';

class MemoryStorage implements StorageLike {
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

test('addCreditToKhata and recordKhataPayment update customer balance, clamp overpayment, and persist transactions', () => {
  const repo = new LocalStorageRepository(new MemoryStorage());

  const first = addCreditToKhata({
    customerMobile: '9876543210',
    customerName: 'Ramesh Sharma',
    amount: 250.5,
    type: 'credit_sale',
    invoiceId: 'INV-2026-0001',
    note: 'Split payment udhaar',
    repo,
    timestamp: '2026-03-15T10:00:00.000Z',
  });

  assert.equal(first.customer.creditBalance, 250.5);
  assert.equal(first.transaction.balanceAfter, 250.5);
  assert.equal(first.transaction.type, 'credit_sale');
  assert.equal(first.transaction.invoiceId, 'INV-2026-0001');

  const second = addCreditToKhata({
    customerMobile: '9876543210',
    amount: 100,
    type: 'manual_credit',
    note: 'Old notebook due',
    repo,
    timestamp: '2026-03-15T10:05:00.000Z',
  });
  assert.equal(second.customer.creditBalance, 350.5);

  const partialPay = recordKhataPayment({
    customerMobile: '9876543210',
    amount: 150.5,
    paymentMethod: 'upi',
    note: 'GPay transfer',
    repo,
    timestamp: '2026-03-15T11:00:00.000Z',
  });
  assert.equal(partialPay.customer.creditBalance, 200);
  assert.equal(partialPay.transaction.amount, 150.5);
  assert.equal(partialPay.transaction.balanceAfter, 200);
  assert.equal(partialPay.transaction.paymentMethod, 'upi');

  // Overpayment is safely capped to remaining balance (200) so creditBalance never goes negative
  const fullPay = recordKhataPayment({
    customerMobile: '9876543210',
    amount: 500,
    paymentMethod: 'cash',
    repo,
    timestamp: '2026-03-15T12:00:00.000Z',
  });
  assert.equal(fullPay.customer.creditBalance, 0);
  assert.equal(fullPay.transaction.amount, 200);
  assert.equal(fullPay.transaction.balanceAfter, 0);

  // Subsequent payment on settled customer is rejected
  assert.throws(
    () =>
      recordKhataPayment({
        customerMobile: '9876543210',
        amount: 50,
        paymentMethod: 'cash',
        repo,
      }),
    /no pending Khata balance/i
  );

  // Transactions persisted newest-first
  const history = repo.getKhataTransactions('9876543210');
  assert.equal(history.length, 4);
  assert.equal(history[0].type, 'payment_received');
  assert.equal(history[0].balanceAfter, 0);
});

test('WhatsApp reminder and payment receipt URL builders include shop name, UPI ID, and settled state', () => {
  const settings = createDefaultShopSettings();
  const customer = {
    mobile: '9876543210',
    name: 'Ramesh',
    totalVisits: 3,
    totalSpent: 750,
    lastVisit: '2026-03-15T10:00:00.000Z',
    creditBalance: 320,
  };

  const reminderUrl = buildKhataReminderWhatsAppUrl(customer, settings);
  assert.ok(reminderUrl.startsWith('https://wa.me/919876543210?text='));
  const decodedReminder = decodeURIComponent(reminderUrl.split('?text=')[1]);
  assert.ok(decodedReminder.includes('Namaste Ramesh'));
  assert.ok(decodedReminder.includes('SmartMart Superstore'));
  assert.ok(decodedReminder.includes('₹320.00'));
  assert.ok(decodedReminder.includes('smartmart@upi'));

  const receiptUrl = buildKhataPaymentReceiptWhatsAppUrl(
    { ...customer, creditBalance: 0 },
    {
      id: 'KHT-PAY-1',
      customerMobile: '9876543210',
      timestamp: '2026-03-15T11:30:00.000Z',
      type: 'payment_received',
      amount: 320,
      paymentMethod: 'upi',
      balanceAfter: 0,
    },
    settings
  );
  const decodedReceipt = decodeURIComponent(receiptUrl.split('?text=')[1]);
  assert.ok(decodedReceipt.includes('₹320.00'));
  assert.ok(decodedReceipt.includes('UPI'));
  assert.ok(decodedReceipt.includes('Settled!'));
});

test('computeKhataKpis aggregates pending balances and today IST collections/new udhaar, and CSV neutralizes formulas', () => {
  const now = new Date('2026-03-15T12:00:00.000Z');
  const customers = [
    {
      mobile: '9876543210',
      name: '=HYPERLINK("bad")',
      totalVisits: 2,
      totalSpent: 400,
      lastVisit: '2026-03-15T10:00:00.000Z',
      creditBalance: 180,
    },
    {
      mobile: '9876500001',
      name: 'Suresh',
      totalVisits: 1,
      totalSpent: 100,
      lastVisit: '2026-03-14T10:00:00.000Z',
      creditBalance: 0,
    },
  ];
  const transactions = [
    {
      id: 'K1',
      customerMobile: '9876543210',
      timestamp: '2026-03-15T09:00:00.000Z',
      type: 'credit_sale' as const,
      amount: 250,
      balanceAfter: 250,
    },
    {
      id: 'K2',
      customerMobile: '9876543210',
      timestamp: '2026-03-15T11:00:00.000Z',
      type: 'payment_received' as const,
      amount: 70,
      paymentMethod: 'cash' as const,
      balanceAfter: 180,
    },
    {
      id: 'K3',
      customerMobile: '9876500001',
      timestamp: '2026-03-13T11:00:00.000Z',
      type: 'credit_sale' as const,
      amount: 500,
      balanceAfter: 500,
    },
  ];

  const kpis = computeKhataKpis(customers, transactions, now);
  assert.equal(kpis.totalPendingUdhaar, 180);
  assert.equal(kpis.customersWithDueCount, 1);
  assert.equal(kpis.collectedToday, 70);
  assert.equal(kpis.newUdhaarToday, 250);

  const csv = serializeKhataToCsv(customers, transactions);
  assert.ok(csv.includes("'=HYPERLINK(\"\"bad\"\")"));
  assert.ok(csv.includes('Pending Khata Balance (INR)'));
});
