export type ProductCategory =
  | 'Snacks & Biscuits'
  | 'Beverages'
  | 'Dairy & Staples'
  | 'Personal Care'
  | 'Household'
  | 'Health & Supplements'
  | 'Stationery'
  | 'Other';

export type GstSlab = 0 | 5 | 12 | 18;

export type ExtractionConfidence = 'high' | 'medium' | 'low';

export interface ExtractedProductData {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  mrp: number;
  suggestedGstRate: GstSlab;
  confidence: ExtractionConfidence;
  notes: string;
}

export interface ValidatedExtractRequest {
  barcode: string;
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: string };

const ALLOWED_CATEGORIES: readonly ProductCategory[] = [
  'Snacks & Biscuits',
  'Beverages',
  'Dairy & Staples',
  'Personal Care',
  'Household',
  'Health & Supplements',
  'Stationery',
  'Other',
];

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);

// 5 MB decoded binary cap (~6.7 MB base64), safely under Express 8mb JSON body limit
const MAX_DECODED_IMAGE_BYTES = 5 * 1024 * 1024;

function stripDataUrlPrefix(raw: string): { base64: string; inferredMime?: string } {
  const trimmed = raw.trim();
  const dataUrlMatch = /^data:(image\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/.exec(trimmed);
  if (dataUrlMatch) {
    return {
      inferredMime: dataUrlMatch[1].toLowerCase(),
      base64: dataUrlMatch[2].replace(/\s+/g, ''),
    };
  }
  return { base64: trimmed.replace(/\s+/g, '') };
}

function normalizeMimeType(mime: string): string {
  const lower = mime.trim().toLowerCase();
  if (lower === 'image/jpg') {
    return 'image/jpeg';
  }
  return lower;
}

export function validateExtractProductRequest(
  body: unknown
): ValidationResult<ValidatedExtractRequest> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const record = body as Record<string, unknown>;
  const rawBarcode = typeof record.barcode === 'string' ? record.barcode.trim() : '';
  if (rawBarcode.length > 64) {
    return { ok: false, error: 'Barcode exceeds maximum allowed length.' };
  }

  if (typeof record.imageBase64 !== 'string' || record.imageBase64.trim().length === 0) {
    return { ok: false, error: 'A product label image is required for AI extraction.' };
  }

  const { base64, inferredMime } = stripDataUrlPrefix(record.imageBase64);
  if (base64.length < 32) {
    return { ok: false, error: 'Image payload is empty or invalid.' };
  }

  // Validate base64 alphabet strictly before sending to Gemini
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) {
    return { ok: false, error: 'Image payload is not valid base64 data.' };
  }

  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (estimatedBytes > MAX_DECODED_IMAGE_BYTES) {
    return {
      ok: false,
      error: 'Image is too large (max 5 MB). Please take or upload a smaller photo.',
    };
  }

  const rawMime =
    typeof record.mimeType === 'string' && record.mimeType.trim().length > 0
      ? normalizeMimeType(record.mimeType)
      : inferredMime
        ? normalizeMimeType(inferredMime)
        : '';

  if (!ALLOWED_MIME_TYPES.has(rawMime)) {
    return {
      ok: false,
      error: 'Unsupported image format. Please upload a JPEG, PNG, or WebP photo.',
    };
  }

  return {
    ok: true,
    value: {
      barcode: rawBarcode,
      imageBase64: base64,
      mimeType: rawMime as 'image/jpeg' | 'image/png' | 'image/webp',
    },
  };
}

function clampString(value: unknown, maxLength: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, maxLength);
}

export function coerceProductCategory(value: unknown): ProductCategory {
  if (typeof value !== 'string') {
    return 'Other';
  }
  const normalized = value.trim().toLowerCase();
  const exact = ALLOWED_CATEGORIES.find((c) => c.toLowerCase() === normalized);
  if (exact) {
    return exact;
  }
  if (/snack|biscuit|chip|namkeen|noodle|chocolate|cookie|candy|confection/.test(normalized)) {
    return 'Snacks & Biscuits';
  }
  if (/beverag|drink|juice|cola|soda|tea|coffee|water|energy/.test(normalized)) {
    return 'Beverages';
  }
  if (/dairy|milk|butter|cheese|paneer|curd|ghee|staple|atta|flour|rice|dal|salt|sugar|spice|oil|grocery/.test(normalized)) {
    return 'Dairy & Staples';
  }
  if (/personal|soap|shampoo|toothpaste|tooth|cream|lotion|cosmetic|hygiene|deodorant|face|skin|hair/.test(normalized)) {
    return 'Personal Care';
  }
  if (/household|detergent|clean|dish|wash|surface|floor|toilet|paper|kitchen|home/.test(normalized)) {
    return 'Household';
  }
  if (/health|supplement|vitamin|calcium|mineral|protein|tablet|capsule|omega|wellness|ayurveda|pharma|nutrition|immunity|syrup/.test(normalized)) {
    return 'Health & Supplements';
  }
  if (/stationery|stationary|pen|pencil|notebook|book|register|marker|highlighter|stapler|tape|glue|eraser|ruler|office|school/.test(normalized)) {
    return 'Stationery';
  }
  return 'Other';
}

export function coerceGstSlab(value: unknown, fallbackCategory: ProductCategory): GstSlab {
  const num = typeof value === 'number' ? value : Number(value);
  if (num === 0 || num === 5 || num === 12 || num === 18) {
    return num;
  }
  if (Number.isFinite(num) && num >= 0) {
    // Snap to closest valid Indian GST slab
    const slabs: readonly GstSlab[] = [0, 5, 12, 18];
    let closest: GstSlab = 5;
    let bestDiff = Infinity;
    for (const slab of slabs) {
      const diff = Math.abs(num - slab);
      if (diff < bestDiff) {
        bestDiff = diff;
        closest = slab;
      }
    }
    return closest;
  }

  switch (fallbackCategory) {
    case 'Dairy & Staples':
      return 5;
    case 'Personal Care':
    case 'Household':
    case 'Health & Supplements':
      return 18;
    case 'Beverages':
    case 'Snacks & Biscuits':
    case 'Stationery':
      return 12;
    default:
      return 5;
  }
}

export function coerceConfidence(value: unknown): ExtractionConfidence {
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase();
    if (lower === 'high' || lower === 'medium' || lower === 'low') {
      return lower;
    }
  }
  return 'low';
}

export function sanitizeExtractedProductData(raw: unknown): ExtractedProductData {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const name = clampString(obj.name, 120);
  const brand = clampString(obj.brand, 60);
  const packSize = clampString(obj.packSize, 40);
  const category = coerceProductCategory(obj.category);

  const rawMrp = typeof obj.mrp === 'number' ? obj.mrp : Number(obj.mrp);
  const mrp =
    Number.isFinite(rawMrp) && rawMrp > 0 && rawMrp <= 999999
      ? Math.round(rawMrp * 100) / 100
      : 0;

  const suggestedGstRate = coerceGstSlab(obj.suggestedGstRate, category);
  let confidence = coerceConfidence(obj.confidence);
  if (!name && mrp === 0) {
    confidence = 'low';
  }

  let notes = clampString(obj.notes, 200);
  if (!notes) {
    notes =
      mrp > 0
        ? `MRP ₹${mrp} read clearly — please verify before saving.`
        : 'Extracted from front pack. MRP not visible — enter price manually or snap back label.';
  }

  return {
    name,
    brand,
    packSize,
    category,
    mrp,
    suggestedGstRate,
    confidence,
    notes,
  };
}
