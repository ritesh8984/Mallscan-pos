import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { Printer, X } from 'lucide-react';
import type { Product } from '../types/pos';
import { formatINR, isValidEan13 } from '../services/barcodeUtils';

interface TestBarcodesModalProps {
  open: boolean;
  products: readonly Product[];
  shopName: string;
  onClose: () => void;
}

function BarcodeSvg({ value }: { value: string }) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;

    const preferredFormat = isValidEan13(value) ? 'EAN13' : 'CODE128';
    try {
      JsBarcode(el, value, {
        format: preferredFormat,
        lineColor: '#0F172A',
        background: '#FFFFFF',
        width: 1.7,
        height: 52,
        displayValue: true,
        font: 'JetBrains Mono, monospace',
        fontSize: 12,
        margin: 6,
      });
    } catch {
      try {
        JsBarcode(el, value, {
          format: 'CODE128',
          lineColor: '#0F172A',
          background: '#FFFFFF',
          width: 1.5,
          height: 52,
          displayValue: true,
          font: 'JetBrains Mono, monospace',
          fontSize: 12,
          margin: 6,
        });
      } catch {
        // Fallback handled gracefully by leaving SVG empty with text caption below
      }
    }
  }, [value]);

  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={`Scannable barcode ${value}`}
      data-testid={`barcode-svg-${value}`}
      className="mx-auto max-w-full"
    />
  );
}

export function TestBarcodesModal({
  open,
  products,
  shopName,
  onClose,
}: TestBarcodesModalProps) {
  if (!open) {
    return null;
  }

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:static print:block print:bg-white print:p-0"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-sheet-title"
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl print:max-h-none print:max-w-none print:rounded-none print:border-0 print:shadow-none">
        {/* Modal Header (Hidden when printing) */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4 print:hidden">
          <div>
            <h2 id="barcode-sheet-title" className="text-lg font-semibold text-slate-900">
              Printable Test Barcodes Sheet
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {products.length} scannable GS1 EAN-13 / Code-128 shelf labels ready for camera or USB scanner testing.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
            >
              <Printer aria-hidden="true" className="h-4 w-4" />
              <span>Print / Save PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close barcode sheet"
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-500 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Printable Grid Area */}
        <div
          id="printable-barcode-sheet"
          className="overflow-y-auto bg-slate-50 p-6 print:overflow-visible print:bg-white print:p-2"
        >
          <div className="mb-4 hidden items-baseline justify-between border-b border-slate-300 pb-2 print:flex">
            <h1 className="text-base font-bold text-slate-900">{shopName} — Barcode Labels</h1>
            <span className="font-mono text-xs text-slate-600">
              {products.length} SKUs
            </span>
          </div>

          {products.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center">
              <p className="text-sm font-medium text-slate-900">No products in inventory</p>
              <p className="mt-1 text-xs text-slate-500">
                Add products to generate printable barcode shelf tags.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 print:grid-cols-3 print:gap-3">
              {products.map((product) => (
                <div
                  key={product.barcode}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 break-inside-avoid print:rounded-md print:border-slate-300 print:p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">
                        {product.name}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {product.brand ? `${product.brand} · ` : ''}
                        {product.packSize || product.category}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-sm font-bold text-slate-900 tabular-nums">
                      {formatINR(product.price)}
                    </span>
                  </div>

                  <div className="mt-3 flex items-center justify-center rounded-lg bg-white pt-1">
                    <BarcodeSvg value={product.barcode} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
