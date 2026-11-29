import {
  coerceGstSlab,
  coerceProductCategory,
  validateExtractProductRequest,
  type GstSlab,
  type ProductCategory,
  type ValidationResult,
} from './productExtractionUtils.ts';

export interface ValidatedSupplierBillRequest {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface SupplierBillExtractedItem {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  qty: number;
  mrp: number;
  sellingPrice: number;
  gstRate: GstSlab;
}

export interface SupplierBillExtractionPayload {
  items: SupplierBillExtractedItem[];
  notes: string;
}

const MAX_SUPPLIER_BILL_ITEMS = 100;

function clampString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

function clampMoney(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 0 || num > 999999) {
    return 0;
  }
  return Math.round(num * 100) / 100;
}

function clampQty(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num) || num < 1) {
    return 1;
  }
  return Math.min(10000, Math.max(1, Math.round(num)));
}

export function validateExtractSupplierBillRequest(
  body: unknown
): ValidationResult<ValidatedSupplierBillRequest> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const result = validateExtractProductRequest({
    barcode: '',
    imageBase64: record.imageBase64,
    mimeType: record.mimeType,
  });

  if (!result.ok) {
    return result;
  }

  return {
    ok: true,
    value: {
      imageBase64: result.value.imageBase64,
      mimeType: result.value.mimeType,
    },
  };
}

export function sanitizeSupplierBillData(raw: unknown): SupplierBillExtractionPayload {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items: SupplierBillExtractedItem[] = [];

  for (const entry of rawItems) {
    if (items.length >= MAX_SUPPLIER_BILL_ITEMS) {
      break;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      continue;
    }

    const row = entry as Record<string, unknown>;
    const name = clampString(row.name, 120);
    if (!name) {
      continue;
    }

    const brand = clampString(row.brand, 60);
    const packSize = clampString(row.packSize, 40);
    const category = coerceProductCategory(row.category ?? `${name} ${brand}`);
    const qty = clampQty(row.qty);
    let mrp = clampMoney(row.mrp);
    let sellingPrice = clampMoney(row.sellingPrice);

    if (sellingPrice === 0 && mrp > 0) {
      sellingPrice = mrp;
    } else if (mrp === 0 && sellingPrice > 0) {
      mrp = sellingPrice;
    }

    const gstRate: GstSlab = coerceGstSlab(row.gstRate, category);

    items.push({
      name,
      brand,
      packSize,
      category,
      qty,
      mrp,
      sellingPrice,
      gstRate,
    });
  }

  const rawNotes = clampString(obj.notes, 240);
  const notes =
    rawNotes ||
    (items.length > 0
      ? `Extracted ${items.length} line item${items.length === 1 ? '' : 's'} from supplier invoice. Verify quantities, rates, and barcodes before saving.`
      : 'No readable line items were found on the invoice photo. You can add rows manually below.');

  return { items, notes };
}
