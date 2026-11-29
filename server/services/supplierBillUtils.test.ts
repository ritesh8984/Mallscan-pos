import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeSupplierBillData,
  validateExtractSupplierBillRequest,
} from './supplierBillUtils.ts';

const SAMPLE_BASE64 = 'a'.repeat(128);

describe('supplierBillUtils', () => {
  it('validates a well-formed supplier bill image payload', () => {
    const res = validateExtractSupplierBillRequest({
      imageBase64: `data:image/jpeg;base64,${SAMPLE_BASE64}`,
      mimeType: 'image/jpeg',
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.value.mimeType, 'image/jpeg');
      assert.equal(res.value.imageBase64, SAMPLE_BASE64);
    }
  });

  it('rejects unsupported mime types and invalid base64 payloads', () => {
    const badMime = validateExtractSupplierBillRequest({
      imageBase64: SAMPLE_BASE64,
      mimeType: 'application/pdf',
    });
    assert.equal(badMime.ok, false);

    const badB64 = validateExtractSupplierBillRequest({
      imageBase64: '!!!not-base64!!!',
      mimeType: 'image/png',
    });
    assert.equal(badB64.ok, false);
  });

  it('sanitizes extracted supplier bill line items, coercing GST slabs and MRP/price defaults', () => {
    const sanitized = sanitizeSupplierBillData({
      items: [
        {
          name: '  Parle-G Gold Biscuits  ',
          brand: 'Parle',
          packSize: '250g',
          category: 'Biscuits',
          qty: 24,
          mrp: 25,
          sellingPrice: 0,
          gstRate: 18,
        },
        {
          name: 'Amul Butter',
          brand: 'Amul',
          packSize: '100g',
          category: 'Dairy',
          qty: -5,
          mrp: 0,
          sellingPrice: 58.5,
          gstRate: 11, // snaps to 12
        },
        {
          name: '   ', // empty name should be skipped
          brand: 'Unknown',
          qty: 10,
          mrp: 100,
        },
      ],
      notes: 'Parsed 2 wholesale lines clearly.',
    });

    assert.equal(sanitized.items.length, 2);
    assert.equal(sanitized.items[0].name, 'Parle-G Gold Biscuits');
    assert.equal(sanitized.items[0].category, 'Snacks & Biscuits');
    assert.equal(sanitized.items[0].sellingPrice, 25);
    assert.equal(sanitized.items[0].gstRate, 18);

    assert.equal(sanitized.items[1].qty, 1);
    assert.equal(sanitized.items[1].mrp, 58.5);
    assert.equal(sanitized.items[1].sellingPrice, 58.5);
    assert.equal(sanitized.items[1].gstRate, 12);
    assert.equal(sanitized.items[1].category, 'Dairy & Staples');
  });

  it('handles empty or malformed AI JSON safely', () => {
    const sanitized = sanitizeSupplierBillData(null);
    assert.deepEqual(sanitized.items, []);
    assert.ok(sanitized.notes.length > 0);
  });
});
