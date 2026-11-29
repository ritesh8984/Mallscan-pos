import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  sanitizeReadBarcodeResponse,
  validateReadBarcodeRequest,
} from './barcodeReadUtils.ts';

const SAMPLE_B64 = 'B'.repeat(120);

describe('barcodeReadUtils', () => {
  it('validates imageBase64 and mimeType strictly', () => {
    const ok = validateReadBarcodeRequest({
      imageBase64: SAMPLE_B64,
      mimeType: 'image/jpeg',
    });
    assert.equal(ok.ok, true);

    const bad = validateReadBarcodeRequest({
      imageBase64: 'short',
      mimeType: 'image/jpeg',
    });
    assert.equal(bad.ok, false);
  });

  it('normalizes spaced EAN-13 digits and rejects invalid or null strings', () => {
    assert.deepEqual(
      sanitizeReadBarcodeResponse({ barcode: '8 901719 110016' }),
      { barcode: '8901719110016' }
    );
    assert.deepEqual(
      sanitizeReadBarcodeResponse({ barcode: 'SKU-CODE-128' }),
      { barcode: 'SKU-CODE-128' }
    );
    assert.deepEqual(
      sanitizeReadBarcodeResponse({ barcode: 'none' }),
      { barcode: null }
    );
    assert.deepEqual(
      sanitizeReadBarcodeResponse({ barcode: '123' }),
      { barcode: null }
    );
    assert.deepEqual(
      sanitizeReadBarcodeResponse({ barcode: null }),
      { barcode: null }
    );
  });
});
