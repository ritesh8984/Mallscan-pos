import type { CartItem, Product } from '../types/pos';
import { normalizeIndianMobile } from './barcodeUtils';

export const SCAN_COOLDOWN_MS = 1200;
export const HID_MAX_INTER_KEY_MS = 55;
export const HID_MIN_BARCODE_LENGTH = 6;

export interface ScanRecord {
  barcode: string;
  timestamp: number;
}

export function isScanInCooldown(
  lastScan: ScanRecord | null,
  nextBarcode: string,
  nowMs: number,
  cooldownMs: number = SCAN_COOLDOWN_MS
): boolean {
  if (!lastScan) {
    return false;
  }
  const normalizedNext = nextBarcode.trim();
  if (lastScan.barcode !== normalizedNext) {
    return false;
  }
  return nowMs - lastScan.timestamp < cooldownMs;
}

export function formatIndianMobileDisplay(mobile: string): string {
  const digits = normalizeIndianMobile(mobile);
  if (digits.length === 10) {
    return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  }
  return digits ? `+91 ${digits}` : '';
}

function computeLineTotal(unitPrice: number, quantity: number, discountAmount: number): number {
  const raw = unitPrice * quantity - discountAmount;
  return Math.max(0, Math.round(raw * 100) / 100);
}

export function upsertCartItem(
  items: readonly CartItem[],
  product: Product
): CartItem[] {
  const existingIndex = items.findIndex((item) => item.barcode === product.barcode);
  if (existingIndex >= 0) {
    const existing = items[existingIndex];
    const nextQty = existing.quantity + 1;
    const updated: CartItem = {
      ...existing,
      quantity: nextQty,
      lineTotal: computeLineTotal(existing.unitPrice, nextQty, existing.discountAmount),
    };
    const next = [...items];
    next[existingIndex] = updated;
    return next;
  }

  const created: CartItem = {
    barcode: product.barcode,
    name: product.name,
    packSize: product.packSize,
    unitPrice: product.price,
    mrp: product.mrp,
    gstRate: product.gstRate,
    quantity: 1,
    discountAmount: 0,
    lineTotal: computeLineTotal(product.price, 1, 0),
  };
  return [created, ...items];
}

export function updateCartItemQuantity(
  items: readonly CartItem[],
  barcode: string,
  delta: number
): CartItem[] {
  const next: CartItem[] = [];
  for (const item of items) {
    if (item.barcode !== barcode) {
      next.push(item);
      continue;
    }
    const nextQty = item.quantity + delta;
    if (nextQty <= 0) {
      continue;
    }
    const maxDiscount = Math.round(item.unitPrice * nextQty * 100) / 100;
    const clampedDiscount = Math.min(item.discountAmount, maxDiscount);
    next.push({
      ...item,
      quantity: nextQty,
      discountAmount: clampedDiscount,
      lineTotal: computeLineTotal(item.unitPrice, nextQty, clampedDiscount),
    });
  }
  return next;
}

export function updateCartItemDiscount(
  items: readonly CartItem[],
  barcode: string,
  rawDiscount: number
): CartItem[] {
  return items.map((item) => {
    if (item.barcode !== barcode) {
      return item;
    }
    const grossLine = Math.round(item.unitPrice * item.quantity * 100) / 100;
    const safeRaw = Number.isFinite(rawDiscount) ? rawDiscount : 0;
    const clampedDiscount =
      Math.round(Math.min(grossLine, Math.max(0, safeRaw)) * 100) / 100;
    return {
      ...item,
      discountAmount: clampedDiscount,
      lineTotal: computeLineTotal(item.unitPrice, item.quantity, clampedDiscount),
    };
  });
}

export function removeCartItem(items: readonly CartItem[], barcode: string): CartItem[] {
  return items.filter((item) => item.barcode !== barcode);
}

export interface StagingCartTotals {
  totalUnits: number;
  uniqueLines: number;
  runningSubtotal: number;
}

export function computeStagingCartTotals(items: readonly CartItem[]): StagingCartTotals {
  let totalUnits = 0;
  let runningSubtotal = 0;

  for (const item of items) {
    totalUnits += item.quantity;
    runningSubtotal += item.lineTotal;
  }

  return {
    totalUnits,
    uniqueLines: items.length,
    runningSubtotal: Math.round(runningSubtotal * 100) / 100,
  };
}

export function isHidBurstValid(
  buffer: string,
  lastKeyTimeMs: number,
  nowMs: number,
  maxGapMs: number = HID_MAX_INTER_KEY_MS,
  minLength: number = HID_MIN_BARCODE_LENGTH
): boolean {
  const trimmed = buffer.trim();
  if (trimmed.length < minLength) {
    return false;
  }
  return nowMs - lastKeyTimeMs <= maxGapMs * 2;
}
