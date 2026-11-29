import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { CornerDownLeft, Plus, Search, X } from 'lucide-react';
import type { Product } from '../types/pos';
import { formatINR, getStockStatus } from '../services/barcodeUtils';

interface QuickProductSearchProps {
  products: readonly Product[];
  onBarcodeSubmit: (barcode: string) => void;
  onSelectProduct: (product: Product) => void;
}

export function QuickProductSearch({
  products,
  onBarcodeSubmit,
  onSelectProduct,
}: QuickProductSearchProps) {
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const trimmed = query.trim();

  const matches = useMemo(() => {
    if (!trimmed) {
      return [];
    }
    const lower = trimmed.toLowerCase();
    return products
      .filter(
        (product) =>
          product.barcode.toLowerCase().includes(lower) ||
          product.name.toLowerCase().includes(lower) ||
          product.brand.toLowerCase().includes(lower)
      )
      .slice(0, 7);
  }, [products, trimmed]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        event.target instanceof Node &&
        !containerRef.current.contains(event.target)
      ) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!trimmed) return;

    // Route barcode-like strings directly through the unified barcode scan pipeline
    const looksLikeBarcode = /^[A-Za-z0-9\-_.]{6,24}$/.test(trimmed) && /\d/.test(trimmed);
    if (looksLikeBarcode) {
      onBarcodeSubmit(trimmed);
      setQuery('');
      setDropdownOpen(false);
      return;
    }

    // If single clear text match exists, add it directly
    if (matches.length === 1) {
      onSelectProduct(matches[0]);
      setQuery('');
      setDropdownOpen(false);
      return;
    }

    // Otherwise open dropdown or pass through if user typed a manual code
    if (matches.length > 0) {
      setDropdownOpen(true);
    } else {
      onBarcodeSubmit(trimmed);
      setQuery('');
      setDropdownOpen(false);
    }
  };

  const handlePickProduct = (product: Product) => {
    onSelectProduct(product);
    setQuery('');
    setDropdownOpen(false);
  };

  return (
    <section
      ref={containerRef}
      aria-label="Manual barcode and product search"
      className="relative rounded-xl border border-slate-200 bg-white p-4"
    >
      <label
        htmlFor="pos-quick-search"
        className="block text-xs font-semibold text-slate-700"
      >
        Manual Barcode Entry or Product Search
      </label>

      <form onSubmit={handleSubmit} className="mt-2 flex gap-2">
        <div className="relative flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
          />
          <input
            id="pos-quick-search"
            type="text"
            value={query}
            onFocus={() => {
              if (trimmed.length > 0) setDropdownOpen(true);
            }}
            onChange={(e) => {
              setQuery(e.target.value);
              setDropdownOpen(e.target.value.trim().length > 0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setDropdownOpen(false);
              }
            }}
            placeholder="Scan / type barcode + Enter, or search by product name..."
            className="h-11 w-full rounded-lg border border-slate-300 bg-slate-50 pr-9 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-500 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
          />
          {query.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setDropdownOpen(false);
              }}
              aria-label="Clear quick search"
              className="absolute top-1/2 right-2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-slate-400 hover:bg-slate-200/70 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="submit"
          className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
        >
          <span>Lookup</span>
          <CornerDownLeft aria-hidden="true" className="h-3.5 w-3.5" />
        </button>
      </form>

      {/* Autocomplete Results Dropdown */}
      {dropdownOpen && trimmed.length > 0 && (
        <div
          role="listbox"
          aria-label="Matching products"
          className="absolute right-4 left-4 z-20 mt-2 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          {matches.length === 0 ? (
            <div className="p-4 text-center">
              <p className="text-xs font-medium text-slate-700">
                No catalog match for &ldquo;{trimmed}&rdquo;
              </p>
              <button
                type="button"
                onClick={() => {
                  onBarcodeSubmit(trimmed);
                  setQuery('');
                  setDropdownOpen(false);
                }}
                className="mt-2 inline-flex h-9 items-center gap-1.5 rounded-lg bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
              >
                <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Lookup / Add &ldquo;{trimmed}&rdquo; as Barcode</span>
              </button>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {matches.map((product) => {
                const status = getStockStatus(product);
                return (
                  <li key={product.barcode}>
                    <button
                      type="button"
                      onClick={() => handlePickProduct(product)}
                      className="flex min-h-[54px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors hover:bg-indigo-50/50"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {product.name}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {[product.brand, product.packSize].filter(Boolean).join(' · ')}{' '}
                          <span className="font-mono text-slate-400">· {product.barcode}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5">
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                            status === 'out_of_stock'
                              ? 'bg-rose-50 text-rose-700'
                              : status === 'low_stock'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {status === 'out_of_stock'
                            ? '0 Out'
                            : `${product.stockQty} left`}
                        </span>
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatINR(product.price)}
                        </span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
