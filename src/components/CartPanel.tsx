import { useState, type FormEvent } from 'react';
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  IndianRupee,
  Minus,
  PauseCircle,
  Percent,
  Plus,
  Receipt,
  ShoppingCart,
  Tag,
  Trash2,
} from 'lucide-react';
import type { BillDiscount, BillDiscountType, CartItem, CartSummary } from '../types/pos';
import { formatINR } from '../services/barcodeUtils';

interface CartPanelProps {
  items: readonly CartItem[];
  summary: CartSummary;
  billDiscount: BillDiscount;
  highlightedBarcode: string | null;
  onUpdateQuantity: (barcode: string, delta: number) => void;
  onUpdateItemDiscount: (barcode: string, discountAmount: number) => void;
  onRemoveItem: (barcode: string) => void;
  onBillDiscountChange: (next: BillDiscount) => void;
  onHoldBill: (note: string) => void;
  onClearCartRequest: () => void;
  onProceedToCheckout: () => void;
}

export function CartPanel({
  items,
  summary,
  billDiscount,
  highlightedBarcode,
  onUpdateQuantity,
  onUpdateItemDiscount,
  onRemoveItem,
  onBillDiscountChange,
  onHoldBill,
  onClearCartRequest,
  onProceedToCheckout,
}: CartPanelProps) {
  const [gstExpanded, setGstExpanded] = useState<boolean>(false);
  const [holdPromptOpen, setHoldPromptOpen] = useState<boolean>(false);
  const [holdNote, setHoldNote] = useState<string>('');

  const handleConfirmHoldSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (items.length === 0) return;
    const trimmed = holdNote.trim();
    setHoldPromptOpen(false);
    setHoldNote('');
    onHoldBill(trimmed);
  };

  const handleBillDiscountTypeChange = (nextType: BillDiscountType) => {
    if (nextType === billDiscount.type) return;
    onBillDiscountChange({
      type: nextType,
      value: nextType === 'percent' ? Math.min(100, billDiscount.value) : billDiscount.value,
    });
  };

  const handleBillDiscountInputChange = (raw: string) => {
    if (raw.trim() === '') {
      onBillDiscountChange({ ...billDiscount, value: 0 });
      return;
    }
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < 0) {
      return;
    }
    const clamped = billDiscount.type === 'percent' ? Math.min(100, parsed) : parsed;
    onBillDiscountChange({ ...billDiscount, value: clamped });
  };

  return (
    <>
      <section
        aria-label="Live mall shopping cart"
        className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white lg:sticky lg:top-5 lg:col-span-5"
      >
        {/* Cart Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <ShoppingCart aria-hidden="true" className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-semibold text-slate-900">Live Cart</h2>
          </div>
          <div className="flex items-center gap-2">
            {!summary.gstEnabled && (
              <span
                data-testid="gst-off-header-badge"
                className="rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
              >
                Simple Bill
              </span>
            )}
            <span
              data-testid="cart-units-badge"
              className="font-mono text-xs font-semibold text-slate-600 tabular-nums"
            >
              {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'items'}
            </span>
          </div>
        </div>

        {/* Cart Items List */}
        <div className="max-h-[380px] min-h-[190px] overflow-y-auto divide-y divide-slate-100">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
              <ShoppingCart aria-hidden="true" className="h-10 w-10 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-900">Cart is empty</p>
              <p className="mt-1 max-w-xs text-xs leading-5 text-slate-500">
                Scan a product barcode with your camera, USB scanner, or use Quick Search to start adding items.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const isHighlighted = highlightedBarcode === item.barcode;
              const grossLine = Math.round(item.unitPrice * item.quantity * 100) / 100;
              const hasMrpDiscount = item.mrp > item.unitPrice;
              return (
                <div
                  key={item.barcode}
                  data-testid={`cart-row-${item.barcode}`}
                  className={`px-4 py-3.5 transition-colors duration-300 sm:px-5 ${
                    isHighlighted ? 'bg-emerald-50/90' : 'bg-white'
                  }`}
                >
                  {/* Row Top: Product Title, Pack Size, Pricing, Line Total */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        <p className="truncate text-sm font-semibold text-slate-900">
                          {item.name}
                        </p>
                        {item.packSize && (
                          <span className="shrink-0 text-xs font-medium text-slate-500">
                            {item.packSize}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-xs text-slate-500 tabular-nums">
                        <span className="font-medium text-slate-700">
                          {formatINR(item.unitPrice)}
                        </span>
                        {hasMrpDiscount && (
                          <span className="text-slate-400 line-through">
                            {formatINR(item.mrp)}
                          </span>
                        )}
                        {summary.gstEnabled && (
                          <span className="text-[11px] text-slate-400">
                            · {item.gstRate}% GST
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono tabular-nums">
                      <p
                        data-testid={`cart-line-total-${item.barcode}`}
                        className="text-sm font-bold text-slate-900"
                      >
                        {formatINR(item.lineTotal)}
                      </p>
                      {item.discountAmount > 0 && (
                        <p className="text-[11px] font-medium text-emerald-700">
                          −{formatINR(item.discountAmount)} off
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Row Controls: Qty Stepper (44px+), Inline Item Discount (₹), Delete */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onUpdateQuantity(item.barcode, -1)}
                        aria-label={`Decrease quantity for ${item.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span
                        data-testid={`cart-qty-${item.barcode}`}
                        className="min-w-[2rem] text-center font-mono text-sm font-bold text-slate-900 tabular-nums"
                      >
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQuantity(item.barcode, 1)}
                        aria-label={`Increase quantity for ${item.name}`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>

                    <div className="flex items-center gap-2">
                      {/* Compact Inline Item Discount (₹) Editor */}
                      <div className="flex h-11 items-center overflow-hidden rounded-lg border border-slate-200 bg-slate-50 focus-within:border-indigo-500 focus-within:bg-white focus-within:ring-2 focus-within:ring-indigo-500/20">
                        <span className="border-r border-slate-200 px-2 text-[11px] font-semibold text-slate-500 whitespace-nowrap">
                          −₹
                        </span>
                        <input
                          type="number"
                          inputMode="decimal"
                          min="0"
                          max={grossLine}
                          step="1"
                          value={item.discountAmount === 0 ? '' : item.discountAmount}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw.trim() === '') {
                              onUpdateItemDiscount(item.barcode, 0);
                              return;
                            }
                            const val = Number(raw);
                            if (Number.isFinite(val) && val >= 0) {
                              onUpdateItemDiscount(item.barcode, val);
                            }
                          }}
                          placeholder="Disc"
                          aria-label={`Item discount in rupees for ${item.name}`}
                          className="h-full w-16 bg-transparent px-2 font-mono text-xs font-semibold text-slate-900 tabular-nums placeholder:font-sans placeholder:font-normal placeholder:text-slate-400 focus:outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => onRemoveItem(item.barcode)}
                        aria-label={`Remove ${item.name} from cart`}
                        className="flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Bill Discount Controls (Visible when cart has items) */}
        {items.length > 0 && (
          <div className="border-t border-slate-200 bg-white px-5 py-3">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="bill-discount-input"
                className="text-xs font-semibold text-slate-700"
              >
                Bill Discount
              </label>

              <div className="flex items-center gap-2">
                <div
                  role="group"
                  aria-label="Bill discount type"
                  className="inline-flex h-9 rounded-lg border border-slate-200 bg-slate-100 p-0.5"
                >
                  <button
                    type="button"
                    onClick={() => handleBillDiscountTypeChange('flat')}
                    aria-pressed={billDiscount.type === 'flat'}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      billDiscount.type === 'flat'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <IndianRupee aria-hidden="true" className="h-3 w-3" />
                    <span>Off</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBillDiscountTypeChange('percent')}
                    aria-pressed={billDiscount.type === 'percent'}
                    className={`inline-flex items-center gap-1 rounded-md px-2.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      billDiscount.type === 'percent'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Percent aria-hidden="true" className="h-3 w-3" />
                    <span>Off</span>
                  </button>
                </div>

                <input
                  id="bill-discount-input"
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max={billDiscount.type === 'percent' ? 100 : summary.netAfterItemDiscounts}
                  step="1"
                  value={billDiscount.value === 0 ? '' : billDiscount.value}
                  onChange={(e) => handleBillDiscountInputChange(e.target.value)}
                  placeholder="0"
                  aria-label={
                    billDiscount.type === 'percent'
                      ? 'Bill discount percentage'
                      : 'Bill discount flat rupees'
                  }
                  className="h-9 w-24 rounded-lg border border-slate-300 bg-white px-2.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
              </div>
            </div>
          </div>
        )}

        {/* Totals Summary & Checkout Footer */}
        <div className="border-t border-slate-200 bg-slate-50 p-5">
          {/* Customer Savings Badge */}
          {summary.totalSavings > 0 && (
            <div
              data-testid="customer-savings-badge"
              className="mb-3 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"
            >
              <span className="flex items-center gap-1.5">
                <Tag aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                <span>Customer Saves</span>
              </span>
              <span className="font-mono tabular-nums">
                {formatINR(summary.totalSavings)}
              </span>
            </div>
          )}

          {/* Line Itemized Summary */}
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between text-slate-600">
              <span>
                Subtotal ({summary.totalUnits}{' '}
                {summary.totalUnits === 1 ? 'unit' : 'units'})
              </span>
              <span
                data-testid="cart-subtotal-gross"
                className="font-mono font-semibold text-slate-900 tabular-nums"
              >
                {formatINR(summary.subtotal)}
              </span>
            </div>

            {summary.discountTotal > 0 && (
              <div className="flex items-center justify-between text-emerald-700">
                <span>
                  Total Discount
                  {summary.billDiscountAmount > 0 && billDiscount.type === 'percent'
                    ? ` (incl. ${billDiscount.value}% bill)`
                    : ''}
                </span>
                <span
                  data-testid="cart-discount-total"
                  className="font-mono font-semibold tabular-nums"
                >
                  −{formatINR(summary.discountTotal)}
                </span>
              </div>
            )}

            {/* GST Breakup Disclosure or GST Off Badge */}
            {summary.gstEnabled ? (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setGstExpanded((prev) => !prev)}
                  disabled={summary.gstSlabs.length === 0}
                  aria-expanded={gstExpanded}
                  className="flex w-full items-center justify-between rounded-md py-1 text-left text-xs text-slate-600 transition-colors hover:text-slate-900 disabled:cursor-default disabled:hover:text-slate-600"
                >
                  <span className="inline-flex items-center gap-1 font-medium">
                    <span>GST Breakup (CGST + SGST incl.)</span>
                    {summary.gstSlabs.length > 0 &&
                      (gstExpanded ? (
                        <ChevronUp aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                      ) : (
                        <ChevronDown aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                      ))}
                  </span>
                  <span
                    data-testid="cart-tax-total"
                    className="font-mono font-semibold text-slate-800 tabular-nums"
                  >
                    {formatINR(summary.taxTotal)}
                  </span>
                </button>

                {gstExpanded && summary.gstSlabs.length > 0 && (
                  <div
                    data-testid="gst-breakup-table"
                    className="mt-1.5 overflow-hidden rounded-lg border border-slate-200 bg-white"
                  >
                    <table className="w-full text-right font-mono text-[11px] tabular-nums">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                        <tr>
                          <th className="px-2.5 py-1.5 text-left font-sans font-semibold">
                            Slab
                          </th>
                          <th className="px-2 py-1.5 font-sans font-semibold">Taxable</th>
                          <th className="px-2 py-1.5 font-sans font-semibold">CGST</th>
                          <th className="px-2.5 py-1.5 font-sans font-semibold">SGST</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {summary.gstSlabs.map((slab) => (
                          <tr key={slab.rate}>
                            <td className="px-2.5 py-1.5 text-left font-semibold text-slate-900">
                              {slab.rate}%
                            </td>
                            <td className="px-2 py-1.5">{formatINR(slab.taxableValue)}</td>
                            <td className="px-2 py-1.5">{formatINR(slab.cgst)}</td>
                            <td className="px-2.5 py-1.5">{formatINR(slab.sgst)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            ) : (
              <div className="pt-1">
                <span
                  data-testid="gst-off-summary-badge"
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600"
                >
                  <Receipt aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  <span>GST Off — Simple Bill</span>
                </span>
              </div>
            )}
          </div>

          {/* Grand Total */}
          <div className="mt-3 flex items-baseline justify-between border-t border-slate-200 pt-3">
            <div>
              <span className="text-sm font-semibold text-slate-900">Grand Total</span>
              {summary.gstEnabled && summary.taxTotal > 0 && (
                <p className="text-[11px] text-slate-500">Incl. all taxes</p>
              )}
            </div>
            <span
              data-testid="cart-grand-total"
              className="font-mono text-2xl font-bold text-slate-900 tabular-nums"
            >
              {formatINR(summary.grandTotal)}
            </span>
          </div>

          {/* Primary Actions */}
          <div className="mt-4 flex flex-col gap-2.5">
            <button
              type="button"
              onClick={onProceedToCheckout}
              disabled={items.length === 0}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-300"
            >
              <span>Proceed to Checkout</span>
              <ArrowRight aria-hidden="true" className="h-4 w-4" />
            </button>

            {items.length > 0 && holdPromptOpen && (
              <form
                onSubmit={handleConfirmHoldSubmit}
                data-testid="hold-bill-note-form"
                className="rounded-lg border border-amber-200 bg-amber-50/80 p-3 space-y-2.5"
              >
                <label
                  htmlFor="hold-bill-note-input"
                  className="block text-xs font-semibold text-amber-900"
                >
                  Optional Note for Parked Bill
                </label>
                <input
                  id="hold-bill-note-input"
                  type="text"
                  maxLength={80}
                  autoFocus
                  value={holdNote}
                  onChange={(e) => setHoldNote(e.target.value)}
                  placeholder='e.g. "Went to grab milk"'
                  className="h-10 w-full rounded-lg border border-amber-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/20"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setHoldPromptOpen(false);
                      setHoldNote('');
                    }}
                    className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    data-testid="confirm-park-bill-btn"
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-amber-700"
                  >
                    <PauseCircle aria-hidden="true" className="h-3.5 w-3.5" />
                    <span>Park Bill</span>
                  </button>
                </div>
              </form>
            )}

            {items.length > 0 && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  data-testid="hold-bill-btn"
                  onClick={() => setHoldPromptOpen((prev) => !prev)}
                  className="flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100"
                >
                  <PauseCircle aria-hidden="true" className="h-4 w-4 text-amber-600" />
                  <span>Hold Bill</span>
                </button>
                <button
                  type="button"
                  onClick={onClearCartRequest}
                  className="flex h-11 w-full items-center justify-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100"
                >
                  Clear Cart
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Mobile Sticky Bottom Checkout Summary Bar (sits cleanly above h-16 mobile nav) */}
      {items.length > 0 && (
        <div
          data-testid="mobile-sticky-checkout-bar"
          className="fixed inset-x-0 bottom-16 z-20 flex items-center justify-between gap-3 border-t border-slate-200 bg-white px-4 py-2.5 shadow-sm lg:hidden print:hidden"
        >
          <div className="min-w-0">
            <p className="text-[11px] font-medium text-slate-500">
              {summary.totalUnits} {summary.totalUnits === 1 ? 'item' : 'items'}
              {summary.totalSavings > 0
                ? ` · Saves ${formatINR(summary.totalSavings)}`
                : ''}
            </p>
            <p className="font-mono text-lg font-bold text-slate-900 tabular-nums">
              {formatINR(summary.grandTotal)}
            </p>
          </div>
          <button
            type="button"
            onClick={onProceedToCheckout}
            className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
          >
            <span>Checkout</span>
            <ArrowRight aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
    </>
  );
}
