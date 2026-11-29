import test from 'node:test';
import assert from 'node:assert/strict';
import type { CartItem } from '../types/pos';
import { calculateCartSummary, roundMoney } from './billingEngine';

function makeItem(overrides: Partial<CartItem>): CartItem {
  const unitPrice = overrides.unitPrice ?? 100;
  const quantity = overrides.quantity ?? 1;
  const discountAmount = overrides.discountAmount ?? 0;
  return {
    barcode: overrides.barcode ?? '8901058851427',
    name: overrides.name ?? 'Test Item',
    packSize: overrides.packSize ?? '100g',
    unitPrice,
    mrp: overrides.mrp ?? unitPrice,
    gstRate: overrides.gstRate ?? 12,
    quantity,
    discountAmount,
    lineTotal: roundMoney(Math.max(0, unitPrice * quantity - discountAmount)),
  };
}

test('calculateCartSummary extracts GST-inclusive CGST/SGST accurately across multiple slabs', () => {
  const items: CartItem[] = [
    // 18% GST inclusive: ₹118 -> Taxable ₹100, GST ₹18 (CGST ₹9, SGST ₹9)
    makeItem({ barcode: '1', name: 'Soap', unitPrice: 118, mrp: 125, gstRate: 18, quantity: 1 }),
    // 5% GST inclusive: ₹105 -> Taxable ₹100, GST ₹5 (CGST ₹2.50, SGST ₹2.50)
    makeItem({ barcode: '2', name: 'Atta', unitPrice: 105, mrp: 110, gstRate: 5, quantity: 1 }),
    // 0% GST: ₹50 -> Taxable ₹50, GST ₹0
    makeItem({ barcode: '3', name: 'Salt', unitPrice: 25, mrp: 28, gstRate: 0, quantity: 2 }),
  ];

  const summary = calculateCartSummary(items, { type: 'flat', value: 0 }, true);

  assert.equal(summary.totalUnits, 4);
  assert.equal(summary.uniqueLines, 3);
  assert.equal(summary.subtotal, 273);
  assert.equal(summary.discountTotal, 0);
  assert.equal(summary.grandTotal, 273);
  assert.equal(summary.taxableTotal, 250);
  assert.equal(summary.taxTotal, 23);
  assert.equal(summary.cgstTotal, 11.5);
  assert.equal(summary.sgstTotal, 11.5);
  assert.equal(summary.gstSlabs.length, 3);
  assert.deepEqual(
    summary.gstSlabs.map((s) => s.rate),
    [0, 5, 12, 18].filter((r) => r !== 12)
  );
  // MRP savings: (125-118)*1 + (110-105)*1 + (28-25)*2 = 7 + 5 + 6 = 18
  assert.equal(summary.mrpSavings, 18);
  assert.equal(summary.totalSavings, 18);
});

test('calculateCartSummary handles item discounts + proportional percent bill discount cleanly', () => {
  const items: CartItem[] = [
    // Gross ₹224, item discount ₹24 -> net ₹200 (12% GST)
    makeItem({
      barcode: '1',
      unitPrice: 112,
      mrp: 120,
      gstRate: 12,
      quantity: 2,
      discountAmount: 24,
    }),
    // Gross ₹100, item discount ₹0 -> net ₹100 (0% GST)
    makeItem({
      barcode: '2',
      unitPrice: 100,
      mrp: 100,
      gstRate: 0,
      quantity: 1,
      discountAmount: 0,
    }),
  ];

  // Net after item discount = ₹300; 10% bill discount = ₹30 -> Grand Total ₹270
  // Proportional split: line 1 gets ₹20 bill discount (final ₹180 @ 12%), line 2 gets ₹10 (final ₹90 @ 0%)
  const summary = calculateCartSummary(items, { type: 'percent', value: 10 }, true);

  assert.equal(summary.subtotal, 324);
  assert.equal(summary.itemDiscountTotal, 24);
  assert.equal(summary.billDiscountAmount, 30);
  assert.equal(summary.discountTotal, 54);
  assert.equal(summary.grandTotal, 270);

  // Verify slab totals sum exactly to grandTotal and taxable + tax === grandTotal
  const slabSum = roundMoney(summary.gstSlabs.reduce((acc, s) => acc + s.lineTotal, 0));
  assert.equal(slabSum, 270);
  assert.equal(roundMoney(summary.taxableTotal + summary.taxTotal), 270);
  assert.equal(roundMoney(summary.cgstTotal + summary.sgstTotal), summary.taxTotal);

  // MRP savings = (120-112)*2 = 16; totalSavings = 16 + 24 + 30 = 70
  assert.equal(summary.mrpSavings, 16);
  assert.equal(summary.totalSavings, 70);
});

test('calculateCartSummary disables GST cleanly when enableGst is false', () => {
  const items: CartItem[] = [
    makeItem({ barcode: '1', unitPrice: 118, mrp: 120, gstRate: 18, quantity: 2 }),
  ];

  const summary = calculateCartSummary(items, { type: 'flat', value: 10 }, false);

  assert.equal(summary.gstEnabled, false);
  assert.equal(summary.taxTotal, 0);
  assert.equal(summary.cgstTotal, 0);
  assert.equal(summary.sgstTotal, 0);
  assert.deepEqual(summary.gstSlabs, []);
  assert.equal(summary.grandTotal, 226);
  assert.equal(summary.taxableTotal, 226);
});

test('calculateCartSummary caps excessive discounts so payable total is never negative', () => {
  const items: CartItem[] = [
    makeItem({ barcode: '1', unitPrice: 50, mrp: 50, gstRate: 5, quantity: 1, discountAmount: 200 }),
  ];

  const flatOver = calculateCartSummary(items, { type: 'flat', value: 500 }, true);
  assert.equal(flatOver.itemDiscountTotal, 50);
  assert.equal(flatOver.billDiscountAmount, 0);
  assert.equal(flatOver.grandTotal, 0);
  assert.equal(flatOver.taxTotal, 0);

  const pctOver = calculateCartSummary(
    [makeItem({ barcode: '2', unitPrice: 80, mrp: 80, gstRate: 18, quantity: 1 })],
    { type: 'percent', value: 150 },
    true
  );
  assert.equal(pctOver.billDiscountAmount, 80);
  assert.equal(pctOver.grandTotal, 0);
  assert.equal(pctOver.taxTotal, 0);
});
