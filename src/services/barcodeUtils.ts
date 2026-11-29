import type { Product } from '../types/pos';

export const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
export const UPI_ID_REGEX = /^[\w.-]{2,256}@[a-zA-Z]{2,64}$/;

/**
 * Computes the standard GS1 Modulo-10 check digit for a 12-digit EAN-13 payload.
 * Odd positions (0-indexed even) have weight 1; even positions (0-indexed odd) have weight 3.
 */
export function computeEan13CheckDigit(first12Digits: string): string {
  const cleaned = first12Digits.trim();
  if (!/^\d{12}$/.test(cleaned)) {
    throw new Error('EAN-13 check digit requires exactly 12 numeric digits.');
  }

  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(cleaned[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }

  const checkDigit = (10 - (sum % 10)) % 10;
  return String(checkDigit);
}

/**
 * Returns a mathematically valid 13-digit EAN-13 barcode from a 12-digit base.
 */
export function makeValidEan13(first12Digits: string): string {
  const cleaned = first12Digits.trim();
  const checkDigit = computeEan13CheckDigit(cleaned);
  return `${cleaned}${checkDigit}`;
}

/**
 * Validates EAN-8 (Modulo-10), UPC-A (Modulo-10), EAN-13 (Modulo-10),
 * or alphanumeric Code-128 barcodes (6 to 24 characters).
 */
export function isValidEan13(code: string): boolean {
  const trimmed = code.trim();
  if (!/^\d{13}$/.test(trimmed)) {
    return false;
  }
  const expected = computeEan13CheckDigit(trimmed.slice(0, 12));
  return trimmed[12] === expected;
}

function isValidGs1Numeric(code: string): boolean {
  const digits = code.split('').map(Number);
  const check = digits[digits.length - 1];
  const payload = digits.slice(0, -1);
  let sum = 0;
  // GS1 weights alternate 3, 1 moving right-to-left from the digit preceding check digit
  for (let i = payload.length - 1, pos = 0; i >= 0; i -= 1, pos += 1) {
    sum += payload[i] * (pos % 2 === 0 ? 3 : 1);
  }
  const expected = (10 - (sum % 10)) % 10;
  return check === expected;
}

export function isValidBarcode(code: string): boolean {
  const trimmed = code.trim();
  if (!trimmed) {
    return false;
  }

  if (/^\d{13}$/.test(trimmed)) {
    return isValidEan13(trimmed);
  }

  if (/^\d{8}$/.test(trimmed) || /^\d{12}$/.test(trimmed)) {
    return isValidGs1Numeric(trimmed);
  }

  // Code-128 alphanumeric store SKU (6–24 chars)
  return /^[A-Za-z0-9\-_.]{6,24}$/.test(trimmed);
}

/**
 * Generates an in-store EAN-13 barcode (GS1 internal prefix 200 + 9 random digits + check digit).
 */
export function generateInternalEan13(): string {
  let randomNine = '';
  for (let i = 0; i < 9; i += 1) {
    randomNine += String(Math.floor(Math.random() * 10));
  }
  return makeValidEan13(`200${randomNine}`);
}

/**
 * Formats numbers in Indian Rupees (₹) using standard Indian lakh/crore grouping and 2 decimals.
 */
export function formatINR(amount: number): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const isNegative = safeAmount < 0;
  const formatted = Math.abs(safeAmount).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${isNegative ? '-' : ''}₹${formatted}`;
}

export function normalizeIndianMobile(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidIndianMobile(mobile: string): boolean {
  return INDIAN_MOBILE_REGEX.test(normalizeIndianMobile(mobile));
}

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export function getStockStatus(product: Pick<Product, 'stockQty' | 'lowStockThreshold'>): StockStatus {
  if (product.stockQty <= 0) {
    return 'out_of_stock';
  }
  if (product.stockQty <= product.lowStockThreshold) {
    return 'low_stock';
  }
  return 'in_stock';
}

export interface InventoryMetrics {
  totalSkus: number;
  lowStockCount: number;
  outOfStockCount: number;
  totalStockValue: number;
}

export function computeInventoryMetrics(products: readonly Product[]): InventoryMetrics {
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let totalStockValue = 0;

  for (const product of products) {
    const status = getStockStatus(product);
    if (status === 'out_of_stock') {
      outOfStockCount += 1;
    } else if (status === 'low_stock') {
      lowStockCount += 1;
    }
    if (product.stockQty > 0 && product.price > 0) {
      totalStockValue += product.stockQty * product.price;
    }
  }

  return {
    totalSkus: products.length,
    lowStockCount,
    outOfStockCount,
    totalStockValue: Math.round(totalStockValue * 100) / 100,
  };
}
