import test from 'node:test';
import assert from 'node:assert/strict';
import {
  coerceGstSlab,
  coerceProductCategory,
  sanitizeExtractedProductData,
  validateExtractProductRequest,
} from './productExtractionUtils';

const SAMPLE_VALID_B64 = Buffer.from('fake-jpeg-binary-payload-for-testing-1234567890').toString(
  'base64'
);

test('validateExtractProductRequest accepts valid JPEG base64 payload and strips data URI prefix', () => {
  const result = validateExtractProductRequest({
    barcode: '8909999999995',
    imageBase64: `data:image/jpeg;base64,${SAMPLE_VALID_B64}`,
    mimeType: 'image/jpeg',
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.value.barcode, '8909999999995');
    assert.equal(result.value.mimeType, 'image/jpeg');
    assert.equal(result.value.imageBase64, SAMPLE_VALID_B64);
  }
});

test('validateExtractProductRequest rejects missing images, bad MIME types, and oversized payloads', () => {
  const missing = validateExtractProductRequest({ barcode: '8901234567890' });
  assert.equal(missing.ok, false);

  const badMime = validateExtractProductRequest({
    barcode: '8901234567890',
    imageBase64: SAMPLE_VALID_B64,
    mimeType: 'application/pdf',
  });
  assert.equal(badMime.ok, false);

  const badB64 = validateExtractProductRequest({
    barcode: '8901234567890',
    imageBase64: '!!!not-valid-base64-at-all-12345678901234567890!!!',
    mimeType: 'image/png',
  });
  assert.equal(badB64.ok, false);

  // > 5MB decoded (~7.1MB base64)
  const huge = validateExtractProductRequest({
    barcode: '8901234567890',
    imageBase64: 'A'.repeat(7_200_000),
    mimeType: 'image/jpeg',
  });
  assert.equal(huge.ok, false);
});

test('sanitizeExtractedProductData normalizes categories, GST slabs, MRP, and confidence safely', () => {
  const clean = sanitizeExtractedProductData({
    name: '  Haldiram Aloo Bhujia  ',
    brand: 'Haldiram',
    packSize: '200g',
    category: 'Indian Snacks & Namkeen',
    mrp: 55.5,
    suggestedGstRate: 12,
    confidence: 'HIGH',
    notes: 'MRP ₹55.50 read clearly from back pack.',
  });

  assert.equal(clean.name, 'Haldiram Aloo Bhujia');
  assert.equal(clean.brand, 'Haldiram');
  assert.equal(clean.packSize, '200g');
  assert.equal(clean.category, 'Snacks & Biscuits');
  assert.equal(clean.mrp, 55.5);
  assert.equal(clean.suggestedGstRate, 12);
  assert.equal(clean.confidence, 'high');

  // Handles negative/NaN MRP and unknown confidence gracefully
  const degraded = sanitizeExtractedProductData({
    name: '',
    mrp: -40,
    category: 'Unclassified',
    suggestedGstRate: 14,
    confidence: 'super-sure',
  });
  assert.equal(degraded.mrp, 0);
  assert.equal(degraded.category, 'Other');
  assert.equal(degraded.suggestedGstRate, 12); // closest valid slab to 14
  assert.equal(degraded.confidence, 'low');
  assert.ok(degraded.notes.includes('manually'));
});

test('coerceProductCategory and coerceGstSlab map retail labels accurately', () => {
  assert.equal(coerceProductCategory('Cold Drinks & Beverages'), 'Beverages');
  assert.equal(coerceProductCategory('Bath Soap & Personal Care'), 'Personal Care');
  assert.equal(coerceProductCategory('Laundry Detergent'), 'Household');
  assert.equal(coerceProductCategory('Health & Supplements'), 'Health & Supplements');
  assert.equal(coerceProductCategory('Calcium + Vitamin D3 Tablets'), 'Health & Supplements');
  assert.equal(coerceProductCategory('Classmate Spiral Notebook Stationery'), 'Stationery');
  assert.equal(coerceGstSlab('invalid', 'Personal Care'), 18);
  assert.equal(coerceGstSlab('invalid', 'Health & Supplements'), 18);
  assert.equal(coerceGstSlab('invalid', 'Stationery'), 12);
  assert.equal(coerceGstSlab('invalid', 'Dairy & Staples'), 5);
});
