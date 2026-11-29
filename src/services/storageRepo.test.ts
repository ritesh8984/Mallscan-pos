import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LocalStorageRepository,
  STORAGE_KEYS,
  validateBackupPayload,
  type StorageLike,
} from './storageRepo';
import { isValidEan13, makeValidEan13 } from './barcodeUtils';

function createMockStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
  };
}

test('LocalStorageRepository seeds 15 valid Indian EAN-13 SKUs and default settings on first load', () => {
  const repo = new LocalStorageRepository(createMockStorage());
  const products = repo.listProducts();
  const settings = repo.getSettings();

  assert.equal(products.length, 15);
  for (const product of products) {
    assert.equal(isValidEan13(product.barcode), true, `Invalid EAN-13 for ${product.name}: ${product.barcode}`);
  }

  const lowStock = products.filter((p) => p.stockQty > 0 && p.stockQty <= p.lowStockThreshold);
  const outOfStock = products.filter((p) => p.stockQty === 0);
  assert.equal(lowStock.length, 2);
  assert.equal(outOfStock.length, 1);

  assert.equal(settings.shopName, 'SmartMart Superstore');
  assert.equal(settings.enableGst, true);
  assert.equal(settings.deliveryMode, 'whatsapp_instant');
});

test('LocalStorageRepository supports product CRUD and non-negative stock adjustment', () => {
  const repo = new LocalStorageRepository(createMockStorage());
  const barcode = makeValidEan13('200123456789');

  repo.saveProduct({
    barcode,
    name: 'Organic Toor Dal',
    brand: 'House Brand',
    packSize: '1kg',
    category: 'Dairy & Staples',
    mrp: 180,
    price: 165,
    gstRate: 5,
    stockQty: 2,
    lowStockThreshold: 5,
    updatedAt: new Date().toISOString(),
  });

  assert.equal(repo.listProducts().length, 16);
  const fetched = repo.getProductByBarcode(barcode);
  assert.equal(fetched?.name, 'Organic Toor Dal');

  const reduced = repo.adjustStock(barcode, -5);
  assert.equal(reduced?.stockQty, 0);

  const incremented = repo.adjustStock(barcode, 3);
  assert.equal(incremented?.stockQty, 3);

  repo.deleteProduct(barcode);
  assert.equal(repo.getProductByBarcode(barcode), undefined);
  assert.equal(repo.listProducts().length, 15);
});

test('LocalStorageRepository exports and restores JSON backups cleanly and rejects malformed files', () => {
  const repoA = new LocalStorageRepository(createMockStorage());
  repoA.saveSettings({
    ...repoA.getSettings(),
    shopName: 'Shree Ganesh Supermart',
    enableGst: false,
  });
  const extraBarcode = makeValidEan13('200987654321');
  repoA.saveProduct({
    barcode: extraBarcode,
    name: 'Haldiram Bhujia Sev',
    brand: 'Haldiram',
    packSize: '200g',
    category: 'Snacks & Biscuits',
    mrp: 58,
    price: 55,
    gstRate: 12,
    stockQty: 12,
    lowStockThreshold: 5,
    updatedAt: new Date().toISOString(),
  });

  const backup = repoA.exportBackup();
  assert.equal(backup.products.length, 16);

  const repoB = new LocalStorageRepository(createMockStorage());
  const restored = repoB.importBackup(backup);
  assert.equal(restored.productsCount, 16);
  assert.equal(repoB.getSettings().shopName, 'Shree Ganesh Supermart');
  assert.equal(repoB.getSettings().enableGst, false);
  assert.equal(repoB.getProductByBarcode(extraBarcode)?.name, 'Haldiram Bhujia Sev');

  const invalidResult = validateBackupPayload({ version: 1, products: 'bad' });
  assert.equal(invalidResult.valid, false);
});

test('LocalStorageRepository recovers safely from corrupted JSON in storage', () => {
  const storage = createMockStorage();
  storage.setItem(STORAGE_KEYS.PRODUCTS, '{broken-json');
  storage.setItem(STORAGE_KEYS.SETTINGS, 'not-an-object');

  const repo = new LocalStorageRepository(storage);
  assert.equal(repo.listProducts().length, 15);
  assert.equal(repo.getSettings().shopName, 'SmartMart Superstore');
});

test('LocalStorageRepository supports HeldBill CRUD sorted newest-first and updateInvoice', () => {
  const repo = new LocalStorageRepository(createMockStorage());
  assert.deepEqual(repo.getHeldBills(), []);

  repo.saveHeldBill({
    id: 'HOLD-1',
    heldAt: '2026-03-15T10:00:00.000Z',
    customer: { isGuest: false, mobile: '9876543210', name: 'Customer A' },
    items: [],
    billDiscount: { type: 'flat', value: 0 },
    note: 'Went to grab milk',
    grandTotal: 120,
  });

  repo.saveHeldBill({
    id: 'HOLD-2',
    heldAt: '2026-03-15T10:05:00.000Z',
    customer: { isGuest: true, mobile: '', name: 'Walk-in Guest' },
    items: [],
    billDiscount: { type: 'flat', value: 0 },
    grandTotal: 45,
  });

  const bills = repo.getHeldBills();
  assert.equal(bills.length, 2);
  assert.equal(bills[0].id, 'HOLD-2');
  assert.equal(bills[1].id, 'HOLD-1');

  repo.deleteHeldBill('HOLD-1');
  assert.equal(repo.getHeldBills().length, 1);
  assert.equal(repo.getHeldBills()[0].id, 'HOLD-2');

  repo.saveInvoice({
    invoiceId: 'INV-2026-0001',
    timestamp: '2026-03-15T10:00:00.000Z',
    customerMobile: '9876543210',
    items: [],
    subtotal: 100,
    discountTotal: 0,
    taxTotal: 0,
    grandTotal: 100,
    paymentMethod: 'cash',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'opened',
  });

  repo.updateInvoice({
    ...repo.getInvoice('INV-2026-0001')!,
    refundedTotal: 50,
    returnStatus: 'partial',
  });
  assert.equal(repo.getInvoice('INV-2026-0001')?.refundedTotal, 50);
  assert.equal(repo.getInvoice('INV-2026-0001')?.returnStatus, 'partial');
});

test('LocalStorageRepository sanitizes Owner PIN settings safely', () => {
  const repo = new LocalStorageRepository(createMockStorage());
  // Attempting to enable PIN without a valid 64-char SHA-256 hash falls back to disabled
  const savedBad = repo.saveSettings({
    ...repo.getSettings(),
    ownerPinEnabled: true,
    ownerPinHash: '1234',
  });
  assert.equal(savedBad.ownerPinEnabled, false);
  assert.equal(savedBad.ownerPinHash, '');

  const validHash = 'a'.repeat(64);
  const savedGood = repo.saveSettings({
    ...repo.getSettings(),
    ownerPinEnabled: true,
    ownerPinHash: validHash,
    pinProtectRevenue: true,
  });
  assert.equal(savedGood.ownerPinEnabled, true);
  assert.equal(savedGood.ownerPinHash, validHash);
  assert.equal(savedGood.pinProtectRevenue, true);
  assert.equal(savedGood.pinProtectSettings, true);
});

test('LocalStorageRepository persists khataTransactions and includes them in JSON backup/restore', () => {
  const repoA = new LocalStorageRepository(createMockStorage());
  repoA.recordKhataTransaction({
    id: 'KHT-1',
    customerMobile: '9876543210',
    timestamp: '2026-11-29T08:00:00.000Z',
    type: 'credit_sale',
    amount: 120,
    invoiceId: 'INV-2026-0001',
    balanceAfter: 120,
  });
  repoA.recordKhataTransaction({
    id: 'KHT-2',
    customerMobile: '9876543210',
    timestamp: '2026-11-29T09:00:00.000Z',
    type: 'payment_received',
    amount: 50,
    paymentMethod: 'upi',
    balanceAfter: 70,
  });
  repoA.recordKhataTransaction({
    id: 'KHT-3',
    customerMobile: '9123456789',
    timestamp: '2026-11-29T08:30:00.000Z',
    type: 'manual_credit',
    amount: 200,
    note: 'Old notebook balance',
    balanceAfter: 200,
  });

  assert.equal(repoA.getKhataTransactions().length, 3);
  assert.equal(repoA.getKhataTransactions()[0].id, 'KHT-2');
  assert.equal(repoA.getKhataTransactions('9876543210').length, 2);

  const backup = repoA.exportBackup();
  assert.equal(backup.khataTransactions?.length, 3);
  assert.equal(validateBackupPayload(backup).valid, true);

  const repoB = new LocalStorageRepository(createMockStorage());
  repoB.importBackup(backup);
  assert.equal(repoB.getKhataTransactions().length, 3);
  assert.equal(repoB.getKhataTransactions('9123456789')[0].amount, 200);
});


