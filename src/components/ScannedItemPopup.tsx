import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Minus,
  Plus,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react';
import type { CartItem, Product } from '../types/pos';
import { formatINR, getStockStatus } from '../services/barcodeUtils';

interface ScannedItemPopupProps {
  product: Product | null;
  cartItem: CartItem | null;
  triggerKey: number;
  gstEnabled: boolean;
  onUpdateQuantity: (barcode: string, delta: number) => void;
  onRemoveItem: (barcode: string) => void;
  onClose: () => void;
}

const AUTO_CLOSE_DURATION_MS = 2800;

export function ScannedItemPopup({
  product,
  cartItem,
  triggerKey,
  gstEnabled,
  onUpdateQuantity,
  onRemoveItem,
  onClose,
}: ScannedItemPopupProps) {
  const [remainingMs, setRemainingMs] = useState<number>(AUTO_CLOSE_DURATION_MS);
  const [isPaused, setIsPaused] = useState<boolean>(false);

  const remainingMsRef = useRef<number>(AUTO_CLOSE_DURATION_MS);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Reset countdown whenever a new scan opens/refreshes the popup
  useEffect(() => {
    if (!product || !cartItem) return;
    remainingMsRef.current = AUTO_CLOSE_DURATION_MS;
    setRemainingMs(AUTO_CLOSE_DURATION_MS);
    setIsPaused(false);
  }, [product, cartItem?.barcode, triggerKey]);

  // Smooth 2.8-second auto-close timer (pauses cleanly on hover or interaction)
  useEffect(() => {
    if (!product || !cartItem || isPaused) {
      return;
    }

    let lastTick = performance.now();
    const interval = window.setInterval(() => {
      const now = performance.now();
      const elapsed = now - lastTick;
      lastTick = now;

      const next = Math.max(0, remainingMsRef.current - elapsed);
      remainingMsRef.current = next;
      setRemainingMs(next);
      if (next <= 0) {
        window.clearInterval(interval);
        onCloseRef.current();
      }
    }, 40);

    return () => window.clearInterval(interval);
  }, [product, cartItem, isPaused, triggerKey]);

  // Close immediately on Escape key
  useEffect(() => {
    if (!product || !cartItem) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [product, cartItem]);

  if (!product || !cartItem) {
    return null;
  }

  const savingsPerUnit = Math.max(0, Math.round((product.mrp - product.price) * 100) / 100);
  const hasDiscount = savingsPerUnit > 0;
  const stockStatus = getStockStatus(product);
  const progressPercent = Math.max(
    0,
    Math.min(100, (remainingMs / AUTO_CLOSE_DURATION_MS) * 100)
  );

  const handleStepperClick = (delta: number) => {
    setIsPaused(true);
    if (delta < 0 && cartItem.quantity <= 1) {
      onRemoveItem(product.barcode);
      onClose();
      return;
    }
    onUpdateQuantity(product.barcode, delta);
  };

  const handleRemove = () => {
    onRemoveItem(product.barcode);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="scanned-item-popup-title"
      data-testid="scanned-item-popup"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
        onPointerDown={() => setIsPaused(true)}
        className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
      >
        {/* Auto-Close Progress Bar */}
        <div className="h-1.5 w-full bg-slate-100">
          <div
            data-testid="scanned-popup-progress"
            className="h-full bg-emerald-500 transition-[width] duration-75 ease-linear"
            style={{ width: `${progressPercent}%` }}
          />
        </div>

        {/* Top Emerald Status + Barcode */}
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 px-5 pt-4 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-700">
              <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
              <span>Scanned &amp; Added to Cart</span>
            </span>
            <span className="font-mono text-xs font-medium text-slate-500 tabular-nums">
              {product.barcode}
            </span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanned product popup"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Product Details & Mall Price Display */}
        <div className="px-5 py-4">
          <h2
            id="scanned-item-popup-title"
            className="text-xl leading-tight font-bold text-slate-900"
          >
            {product.name}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {[product.brand, product.packSize].filter(Boolean).join(' · ') || product.category}
          </p>

          {/* Price + MRP + Save Pill */}
          <div className="mt-4 flex flex-wrap items-baseline gap-2.5">
            <span
              data-testid="scanned-popup-price"
              className="font-mono text-3xl font-extrabold tracking-tight text-slate-900 tabular-nums"
            >
              {formatINR(product.price)}
            </span>
            {hasDiscount && (
              <>
                <span className="font-mono text-sm text-slate-400 line-through tabular-nums">
                  {formatINR(product.mrp)}
                </span>
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-xs font-bold text-emerald-700 tabular-nums">
                  Save {formatINR(savingsPerUnit)}
                </span>
              </>
            )}
          </div>

          {/* GST & Stock Status Indicators */}
          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
            {gstEnabled && (
              <span className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 font-mono font-semibold text-slate-700 tabular-nums">
                GST {product.gstRate}% Incl.
              </span>
            )}
            {stockStatus === 'out_of_stock' ? (
              <span className="rounded-md bg-rose-50 px-2 py-1 font-semibold text-rose-700">
                Out of Stock (0)
              </span>
            ) : stockStatus === 'low_stock' ? (
              <span className="rounded-md bg-amber-50 px-2 py-1 font-semibold text-amber-700">
                Low Stock ({product.stockQty} left)
              </span>
            ) : (
              <span className="rounded-md bg-emerald-50 px-2 py-1 font-semibold text-emerald-700">
                In Stock ({product.stockQty})
              </span>
            )}
          </div>

          {/* Inline Quantity Stepper + Live Line Total */}
          <div className="mt-5 flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleStepperClick(-1)}
                aria-label="Decrease scanned item quantity"
                data-testid="scanned-popup-qty-minus"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-100"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span
                data-testid="scanned-popup-qty"
                className="min-w-[36px] text-center font-mono text-lg font-bold text-slate-900 tabular-nums"
              >
                {cartItem.quantity}
              </span>
              <button
                type="button"
                onClick={() => handleStepperClick(1)}
                aria-label="Increase scanned item quantity"
                data-testid="scanned-popup-qty-plus"
                className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-700 transition-colors hover:bg-slate-100"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>

            <div className="text-right">
              <span className="block text-[11px] font-medium text-slate-500">
                Line Total
              </span>
              <span
                data-testid="scanned-popup-line-total"
                className="font-mono text-lg font-bold text-emerald-700 tabular-nums"
              >
                {formatINR(cartItem.lineTotal)}
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2.5 border-t border-slate-100 bg-slate-50 px-5 py-3.5">
          <button
            type="button"
            onClick={handleRemove}
            data-testid="scanned-popup-remove-btn"
            className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3.5 text-sm font-semibold text-rose-600 transition-colors hover:bg-rose-50"
          >
            <Trash2 aria-hidden="true" className="h-4 w-4" />
            <span>Remove</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            data-testid="scanned-popup-next-btn"
            className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
          >
            <ScanLine aria-hidden="true" className="h-4 w-4" />
            <span>Scan Next Item</span>
          </button>
        </div>
      </div>
    </div>
  );
}
