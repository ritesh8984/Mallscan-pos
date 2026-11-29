import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStagingCartTotals,
  formatIndianMobileDisplay,
  isHidBurstValid,
  isScanInCooldown,
  removeCartItem,
  SCAN_COOLDOWN_MS,
  updateCartItemQuantity,
  upsertCartItem,
} from './posScannerLogic';
import type { Product } from '../types/pos';
import { makeValidEan13 } from './barcodeUtils';

const SAMPLE_PRODUCT: Product = {
  barcode: makeValidEan13('890171911001'),
  name: 'Parle-G Gold Biscuits',
  brand: 'Parle',
  packSize: '250g',
  category: 'Snacks & Biscuits',
  mrp: 25,
  price: 24.5,
  gstRate: 18,
  stockQty: 20,
  lowStockThreshold: 5,
  updatedAt: '2026-11-28T09:00:00.000Z',
};

const SECOND_PRODUCT: Product = {
  barcode: makeValidEan13('890105885142'),
  name: 'Maggi 2-Minute Masala Noodles',
  brand: 'Nestle',
  packSize: '70g',
  category: 'Snacks & Biscuits',
  mrp: 14,
  price: 14,
  gstRate: 12,
  stockQty: 30,
  lowStockThreshold: 5,
  updatedAt: '2026-11-28T09:00:00.000Z',
};

test('isScanInCooldown blocks identical barcode within 1.2s and allows different barcode immediately', () => {
  const last = { barcode: '8901719110016', timestamp: 1000 };
  assert.equal(isScanInCooldown(last, '8901719110016', 1000 + SCAN_COOLDOWN_MS - 1), true);
  assert.equal(isScanInCooldown(last, '8901719110016', 1000 + SCAN_COOLDOWN_MS), false);
  assert.equal(isScanInCooldown(last, '8901058851427', 1050), false);
  assert.equal(isScanInCooldown(null, '8901719110016', 1000), false);
});

test('formatIndianMobileDisplay formats 10-digit numbers cleanly with +91 spacing', () => {
  assert.equal(formatIndianMobileDisplay('9876543210'), '+91 98765 43210');
  assert.equal(formatIndianMobileDisplay('+919876543210'), '+91 98765 43210');
});

test('upsertCartItem auto-increments duplicates and computes accurate totals', () => {
  let cart = upsertCartItem([], SAMPLE_PRODUCT);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);
  assert.equal(cart[0].lineTotal, 24.5);

  cart = upsertCartItem(cart, SAMPLE_PRODUCT);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 2);
  assert.equal(cart[0].lineTotal, 49);

  cart = upsertCartItem(cart, SECOND_PRODUCT);
  assert.equal(cart.length, 2);

  const totals = computeStagingCartTotals(cart);
  assert.deepEqual(totals, {
    totalUnits: 3,
    uniqueLines: 2,
    runningSubtotal: 63,
  });

  cart = updateCartItemQuantity(cart, SECOND_PRODUCT.barcode, -1);
  assert.equal(cart.length, 1);

  cart = removeCartItem(cart, SAMPLE_PRODUCT.barcode);
  assert.equal(cart.length, 0);
});

test('isHidBurstValid accepts rapid hardware barcode bursts and rejects slow or short input', () => {
  assert.equal(isHidBurstValid('8901719110016', 1000, 1030), true);
  assert.equal(isHidBurstValid('12345', 1000, 1020), false);
  assert.equal(isHidBurstValid('8901719110016', 1000, 1300), false);
});
