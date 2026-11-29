import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEan13CheckDigit,
  computeInventoryMetrics,
  formatINR,
  generateInternalEan13,
  getStockStatus,
  isValidBarcode,
  isValidEan13,
  isValidIndianMobile,
  makeValidEan13,
} from './barcodeUtils';
import type { Product } from '../types/pos';

test('computeEan13CheckDigit matches standard GS1 Modulo-10 examples', () => {
  // Known GS1 check digit: 400638133393 -> 1
  assert.equal(computeEan13CheckDigit('400638133393'), '1');
  assert.equal(makeValidEan13('400638133393'), '4006381333931');
  assert.equal(isValidEan13('4006381333931'), true);
  assert.equal(isValidEan13('4006381333932'), false);
});

test('computeEan13CheckDigit throws on non-12-digit inputs', () => {
  assert.throws(() => computeEan13CheckDigit('12345'));
  assert.throws(() => computeEan13CheckDigit('89010588514A'));
});

test('isValidBarcode accepts valid EAN-13, EAN-8, UPC-A, and Code-128 while rejecting bad check digits', () => {
  const validIndia = makeValidEan13('890105885142');
  assert.equal(isValidBarcode(validIndia), true);

  // Flip check digit
  const badCheck = `${validIndia.slice(0, 12)}${(Number(validIndia[12]) + 1) % 10}`;
  assert.equal(isValidBarcode(badCheck), false);

  // Valid EAN-8 (96385074) and UPC-A (036000291452)
  assert.equal(isValidBarcode('96385074'), true);
  assert.equal(isValidBarcode('036000291452'), true);

  // Valid alphanumeric Code-128
  assert.equal(isValidBarcode('STORE-ITEM-01'), true);
  assert.equal(isValidBarcode('AB12'), false); // too short
});

test('generateInternalEan13 produces valid 200-prefixed EAN-13 codes', () => {
  for (let i = 0; i < 10; i += 1) {
    const code = generateInternalEan13();
    assert.equal(code.length, 13);
    assert.ok(code.startsWith('200'));
    assert.equal(isValidEan13(code), true);
  }
});

test('formatINR formats Indian currency with ₹ symbol and Indian grouping', () => {
  assert.equal(formatINR(0), '₹0.00');
  assert.equal(formatINR(45), '₹45.00');
  assert.equal(formatINR(1245.5), '₹1,245.50');
  assert.equal(formatINR(125000), '₹1,25,000.00');
  assert.equal(formatINR(-50), '-₹50.00');
});

test('isValidIndianMobile validates strict 10-digit numbers starting with 6-9', () => {
  assert.equal(isValidIndianMobile('9876543210'), true);
  assert.equal(isValidIndianMobile('+91 61234 56789'), true);
  assert.equal(isValidIndianMobile('5123456789'), false);
  assert.equal(isValidIndianMobile('987654321'), false);
});

test('computeInventoryMetrics counts low stock, out of stock, and stock value accurately', () => {
  const sample: Product[] = [
    {
      barcode: makeValidEan13('890105885142'),
      name: 'Item A',
      brand: 'Brand A',
      packSize: '100g',
      category: 'Snacks & Biscuits',
      mrp: 50,
      price: 45,
      gstRate: 12,
      stockQty: 10,
      lowStockThreshold: 5,
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      barcode: makeValidEan13('890105885143'),
      name: 'Item B',
      brand: 'Brand B',
      packSize: '200g',
      category: 'Beverages',
      mrp: 100,
      price: 100,
      gstRate: 18,
      stockQty: 3,
      lowStockThreshold: 5,
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
    {
      barcode: makeValidEan13('890105885144'),
      name: 'Item C',
      brand: 'Brand C',
      packSize: '1kg',
      category: 'Dairy & Staples',
      mrp: 30,
      price: 28,
      gstRate: 0,
      stockQty: 0,
      lowStockThreshold: 5,
      updatedAt: '2026-11-28T00:00:00.000Z',
    },
  ];

  assert.equal(getStockStatus(sample[0]), 'in_stock');
  assert.equal(getStockStatus(sample[1]), 'low_stock');
  assert.equal(getStockStatus(sample[2]), 'out_of_stock');

  const metrics = computeInventoryMetrics(sample);
  assert.deepEqual(metrics, {
    totalSkus: 3,
    lowStockCount: 1,
    outOfStockCount: 1,
    totalStockValue: 750,
  });
});
