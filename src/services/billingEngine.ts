import {
  GST_SLABS,
  type BillDiscount,
  type CartItem,
  type CartSummary,
  type GstSlab,
  type GstSlabBreakdown,
} from '../types/pos';

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  const rounded = Math.round(value * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

interface NormalizedLine {
  gstRate: GstSlab;
  quantity: number;
  grossLine: number;
  itemDiscount: number;
  netBeforeBillDiscount: number;
  mrpSavings: number;
}

const DEFAULT_BILL_DISCOUNT: BillDiscount = { type: 'flat', value: 0 };

/**
 * Pure Indian retail GST-inclusive billing engine.
 * - Indian retail selling prices (`unitPrice`) are GST-inclusive.
 * - Supports per-item flat discounts (`item.discountAmount`) and bill-level flat ₹ or % discounts.
 * - Distributes bill-level discounts proportionally across lines before extracting included CGST/SGST.
 * - When `enableGst` is false, taxTotal is 0 and gstSlabs is empty.
 */
export function calculateCartSummary(
  items: readonly CartItem[],
  billDiscount: BillDiscount = DEFAULT_BILL_DISCOUNT,
  enableGst = true
): CartSummary {
  const normalizedLines: NormalizedLine[] = [];

  let totalUnits = 0;
  let subtotal = 0;
  let itemDiscountTotal = 0;
  let netAfterItemDiscounts = 0;
  let mrpSavings = 0;

  for (const item of items) {
    const quantity = Math.max(0, Math.floor(Number.isFinite(item.quantity) ? item.quantity : 0));
    if (quantity === 0) {
      continue;
    }

    const unitPrice = Math.max(0, Number.isFinite(item.unitPrice) ? item.unitPrice : 0);
    const mrp = Math.max(0, Number.isFinite(item.mrp) ? item.mrp : 0);
    const grossLine = roundMoney(unitPrice * quantity);
    const rawItemDiscount = Number.isFinite(item.discountAmount) ? item.discountAmount : 0;
    const itemDiscount = roundMoney(Math.min(grossLine, Math.max(0, rawItemDiscount)));
    const netBeforeBillDiscount = roundMoney(Math.max(0, grossLine - itemDiscount));
    const lineMrpSavings = roundMoney(Math.max(0, mrp - unitPrice) * quantity);

    totalUnits += quantity;
    subtotal = roundMoney(subtotal + grossLine);
    itemDiscountTotal = roundMoney(itemDiscountTotal + itemDiscount);
    netAfterItemDiscounts = roundMoney(netAfterItemDiscounts + netBeforeBillDiscount);
    mrpSavings = roundMoney(mrpSavings + lineMrpSavings);

    normalizedLines.push({
      gstRate: item.gstRate,
      quantity,
      grossLine,
      itemDiscount,
      netBeforeBillDiscount,
      mrpSavings: lineMrpSavings,
    });
  }

  // Compute capped bill-level discount so payable Grand Total is never < 0
  const safeDiscountValue =
    billDiscount && Number.isFinite(billDiscount.value) ? Math.max(0, billDiscount.value) : 0;

  let rawBillDiscount = 0;
  if (billDiscount?.type === 'percent') {
    const clampedPercent = Math.min(100, safeDiscountValue);
    rawBillDiscount = (netAfterItemDiscounts * clampedPercent) / 100;
  } else {
    rawBillDiscount = safeDiscountValue;
  }

  const billDiscountAmount = roundMoney(
    Math.min(netAfterItemDiscounts, Math.max(0, rawBillDiscount))
  );
  const discountTotal = roundMoney(itemDiscountTotal + billDiscountAmount);
  const grandTotal = roundMoney(Math.max(0, netAfterItemDiscounts - billDiscountAmount));
  const totalSavings = roundMoney(mrpSavings + itemDiscountTotal + billDiscountAmount);

  if (!enableGst) {
    return {
      totalUnits,
      uniqueLines: normalizedLines.length,
      subtotal,
      itemDiscountTotal,
      netAfterItemDiscounts,
      billDiscountAmount,
      discountTotal,
      taxableTotal: grandTotal,
      cgstTotal: 0,
      sgstTotal: 0,
      taxTotal: 0,
      grandTotal,
      mrpSavings,
      totalSavings,
      gstEnabled: false,
      gstSlabs: [],
    };
  }

  // Distribute bill-level discount proportionally across non-zero lines
  // Allocate rounding remainder to the last positive-net line so sum(finalLine) === grandTotal
  const slabLineTotals = new Map<GstSlab, number>();
  let allocatedBillDiscount = 0;
  const lastPositiveIndex = normalizedLines.reduce(
    (lastIdx, line, idx) => (line.netBeforeBillDiscount > 0 ? idx : lastIdx),
    -1
  );

  for (let i = 0; i < normalizedLines.length; i += 1) {
    const line = normalizedLines[i];
    let lineBillShare = 0;

    if (billDiscountAmount > 0 && netAfterItemDiscounts > 0 && line.netBeforeBillDiscount > 0) {
      if (i === lastPositiveIndex) {
        lineBillShare = roundMoney(billDiscountAmount - allocatedBillDiscount);
      } else {
        lineBillShare = roundMoney(
          (line.netBeforeBillDiscount / netAfterItemDiscounts) * billDiscountAmount
        );
        allocatedBillDiscount = roundMoney(allocatedBillDiscount + lineBillShare);
      }
    }

    const finalLineTotal = roundMoney(Math.max(0, line.netBeforeBillDiscount - lineBillShare));
    const prevBucket = slabLineTotals.get(line.gstRate) ?? 0;
    slabLineTotals.set(line.gstRate, roundMoney(prevBucket + finalLineTotal));
  }

  // Build ordered GST slab breakdown (0%, 5%, 12%, 18%) for slabs present in cart
  const gstSlabs: GstSlabBreakdown[] = [];
  let taxableTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let taxTotal = 0;

  for (const rate of GST_SLABS) {
    if (!slabLineTotals.has(rate)) {
      continue;
    }
    const lineTotal = roundMoney(slabLineTotals.get(rate) ?? 0);
    if (rate === 0) {
      gstSlabs.push({
        rate,
        taxableValue: lineTotal,
        cgst: 0,
        sgst: 0,
        totalGst: 0,
        lineTotal,
      });
      taxableTotal = roundMoney(taxableTotal + lineTotal);
      continue;
    }

    const taxableValue = roundMoney(lineTotal / (1 + rate / 100));
    const totalGst = roundMoney(lineTotal - taxableValue);
    const cgst = roundMoney(totalGst / 2);
    const sgst = roundMoney(totalGst - cgst);

    gstSlabs.push({
      rate,
      taxableValue,
      cgst,
      sgst,
      totalGst,
      lineTotal,
    });

    taxableTotal = roundMoney(taxableTotal + taxableValue);
    cgstTotal = roundMoney(cgstTotal + cgst);
    sgstTotal = roundMoney(sgstTotal + sgst);
    taxTotal = roundMoney(taxTotal + totalGst);
  }

  return {
    totalUnits,
    uniqueLines: normalizedLines.length,
    subtotal,
    itemDiscountTotal,
    netAfterItemDiscounts,
    billDiscountAmount,
    discountTotal,
    taxableTotal,
    cgstTotal,
    sgstTotal,
    taxTotal,
    grandTotal,
    mrpSavings,
    totalSavings,
    gstEnabled: true,
    gstSlabs,
  };
}
