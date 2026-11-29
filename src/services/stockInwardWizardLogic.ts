import {
  PRODUCT_CATEGORIES,
  type ExtractedProductData,
  type GstSlab,
  type Product,
  type ProductCategory,
} from '../types/pos';

export type WizardStep = 1 | 2 | 3;

export type WizardDataOrigin = 'ai' | 'existing' | 'manual';

export interface StockInwardWizardDraft {
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  mrp: string;
  price: string;
  stockQty: string;
  gstRate: GstSlab;
  lowStockThreshold: number;
  origin: WizardDataOrigin;
  aiNeedsMrpEntry: boolean;
}

export interface WizardDraftValidationErrors {
  name?: string;
  mrp?: string;
  price?: string;
  stockQty?: string;
}

function normalizeCategoryValue(raw: string): ProductCategory {
  const match = PRODUCT_CATEGORIES.find(
    (cat) => cat.toLowerCase() === raw.trim().toLowerCase()
  );
  return match ?? 'Other';
}

export function createEmptyWizardDraft(barcode: string): StockInwardWizardDraft {
  return {
    barcode: barcode.trim(),
    name: '',
    brand: '',
    packSize: '',
    category: 'Snacks & Biscuits',
    mrp: '',
    price: '',
    stockQty: '10',
    gstRate: 12,
    lowStockThreshold: 5,
    origin: 'manual',
    aiNeedsMrpEntry: false,
  };
}

export function createDraftFromProduct(product: Product): StockInwardWizardDraft {
  return {
    barcode: product.barcode,
    name: product.name,
    brand: product.brand,
    packSize: product.packSize,
    category: normalizeCategoryValue(product.category),
    mrp: String(product.mrp),
    price: String(product.price),
    stockQty: String(product.stockQty),
    gstRate: product.gstRate,
    lowStockThreshold: product.lowStockThreshold,
    origin: 'existing',
    aiNeedsMrpEntry: false,
  };
}

/**
 * Applies Gemini Vision front-of-pack extraction onto a Step 3 wizard draft.
 * When MRP > 0, fills both MRP and Selling Price. When MRP === 0 (typical for front packs),
 * flags `aiNeedsMrpEntry: true` so the UI gently highlights Selling Price and offers Snap Back Label.
 */
export function applyAiExtractionToDraft(
  draft: StockInwardWizardDraft,
  extracted: ExtractedProductData
): StockInwardWizardDraft {
  const hasExtractedMrp = Number.isFinite(extracted.mrp) && extracted.mrp > 0;
  const formattedMrp = hasExtractedMrp ? String(extracted.mrp) : draft.mrp;
  const formattedPrice = hasExtractedMrp ? String(extracted.mrp) : draft.price;

  return {
    ...draft,
    name: extracted.name.trim() || draft.name,
    brand: extracted.brand.trim() || draft.brand,
    packSize: extracted.packSize.trim() || draft.packSize,
    category: normalizeCategoryValue(extracted.category),
    mrp: formattedMrp,
    price: formattedPrice,
    gstRate: extracted.suggestedGstRate,
    origin: 'ai',
    aiNeedsMrpEntry: !hasExtractedMrp && formattedPrice.trim() === '',
  };
}

/**
 * Applies a quick "Snap Back Label for MRP" AI capture to fill ONLY MRP and Selling Price,
 * preserving the shopkeeper's already-reviewed Name, Brand, Pack Size, Category, and Stock Qty.
 */
export function applyBackLabelMrpToDraft(
  draft: StockInwardWizardDraft,
  extracted: ExtractedProductData
): { draft: StockInwardWizardDraft; foundMrp: boolean } {
  const hasExtractedMrp = Number.isFinite(extracted.mrp) && extracted.mrp > 0;
  if (!hasExtractedMrp) {
    return { draft, foundMrp: false };
  }

  const mrpStr = String(extracted.mrp);
  const shouldSyncSellingPrice =
    draft.price.trim() === '' || draft.price.trim() === draft.mrp.trim();

  return {
    foundMrp: true,
    draft: {
      ...draft,
      mrp: mrpStr,
      price: shouldSyncSellingPrice ? mrpStr : draft.price,
      aiNeedsMrpEntry: false,
    },
  };
}

export function validateWizardDraft(
  draft: StockInwardWizardDraft
): WizardDraftValidationErrors {
  const errors: WizardDraftValidationErrors = {};

  if (draft.name.trim().length < 2) {
    errors.name = 'Enter a product name (at least 2 characters).';
  }

  const priceVal = Number(draft.price);
  if (draft.price.trim() === '' || !Number.isFinite(priceVal) || priceVal <= 0) {
    errors.price = 'Enter a valid selling price (₹).';
  }

  if (draft.mrp.trim() !== '') {
    const mrpVal = Number(draft.mrp);
    if (!Number.isFinite(mrpVal) || mrpVal <= 0) {
      errors.mrp = 'Enter a valid positive MRP (₹) or leave blank.';
    }
  }

  const stockVal = Number(draft.stockQty);
  if (
    draft.stockQty.trim() === '' ||
    !Number.isFinite(stockVal) ||
    !Number.isInteger(stockVal) ||
    stockVal < 0
  ) {
    errors.stockQty = 'Enter a whole number for stock qty (0 or more).';
  }

  return errors;
}

/**
 * Converts a validated Step 3 draft into a permanent Product record.
 * If MRP was left blank, defaults MRP to the entered Selling Price so Indian retail display stays valid.
 */
export function buildProductFromWizardDraft(
  draft: StockInwardWizardDraft,
  nowIso: string = new Date().toISOString()
): Product {
  const sellingPrice = Math.round(Number(draft.price) * 100) / 100;
  const parsedMrp = Number(draft.mrp);
  const mrp =
    draft.mrp.trim() !== '' && Number.isFinite(parsedMrp) && parsedMrp > 0
      ? Math.round(parsedMrp * 100) / 100
      : sellingPrice;

  return {
    barcode: draft.barcode.trim(),
    name: draft.name.trim(),
    brand: draft.brand.trim(),
    packSize: draft.packSize.trim(),
    category: normalizeCategoryValue(draft.category),
    mrp,
    price: sellingPrice,
    gstRate: draft.gstRate,
    stockQty: Math.max(0, Math.round(Number(draft.stockQty))),
    lowStockThreshold: draft.lowStockThreshold,
    updatedAt: nowIso,
  };
}
