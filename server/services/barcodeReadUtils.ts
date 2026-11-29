import {
  validateExtractSupplierBillRequest,
  type ValidatedSupplierBillRequest,
} from './supplierBillUtils.ts';
import type { ValidationResult } from './productExtractionUtils.ts';

export interface ReadBarcodeResult {
  barcode: string | null;
}

const BARCODE_CLEAN_PATTERN = /^[A-Za-z0-9\-_.]{6,24}$/;

export function validateReadBarcodeRequest(
  body: unknown
): ValidationResult<ValidatedSupplierBillRequest> {
  return validateExtractSupplierBillRequest(body);
}

/**
 * Sanitizes Gemini Vision's `{ barcode: string | null }` output so only clean,
 * plausible 1D/2D retail barcode tokens (6–24 chars) pass through.
 */
export function sanitizeReadBarcodeResponse(raw: unknown): ReadBarcodeResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { barcode: null };
  }

  const record = raw as Record<string, unknown>;
  const value = record.barcode;
  if (typeof value !== 'string') {
    return { barcode: null };
  }

  // Strip whitespace/spaces often inserted between printed EAN-13 digit groups (e.g., "8 901719 110016")
  const compact = value.replace(/\s+/g, '').trim();
  if (!compact || /^(null|none|unknown|n\/a)$/i.test(compact)) {
    return { barcode: null };
  }

  if (!BARCODE_CLEAN_PATTERN.test(compact)) {
    return { barcode: null };
  }

  return { barcode: compact };
}
