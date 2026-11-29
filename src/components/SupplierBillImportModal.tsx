import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertCircle,
  Barcode,
  Camera,
  CheckCircle2,
  FileScan,
  Loader2,
  Plus,
  ScanLine,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  GST_SLABS,
  PRODUCT_CATEGORIES,
  type CsvImportMode,
  type GstSlab,
  type Product,
  type ProductCategory,
} from '../types/pos';
import {
  compressImageFile,
  extractSupplierBillFromImage,
} from '../services/imageUtils';
import { generateInternalEan13 } from '../services/barcodeUtils';
import { playScanSuccessBeep } from '../services/soundFeedback';
import { BarcodeScannerPanel } from './BarcodeScannerPanel';
import { useHardwareScanner } from '../hooks/useHardwareScanner';
import { useToast } from './ToastProvider';

interface SupplierBillImportModalProps {
  open: boolean;
  existingProducts: readonly Product[];
  onBatchSaveProducts: (products: readonly Product[]) => void;
  onClose: () => void;
}

interface EditableBillRow {
  rowId: string;
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  qty: number;
  mrp: number;
  sellingPrice: number;
  gstRate: GstSlab;
}

const VALID_BARCODE_RE = /^[A-Za-z0-9\-_.]{6,24}$/;

function createRowId(): string {
  return `bill-row-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function SupplierBillImportModal({
  open,
  existingProducts,
  onBatchSaveProducts,
  onClose,
}: SupplierBillImportModalProps) {
  const { showToast } = useToast();
  const billFileInputRef = useRef<HTMLInputElement | null>(null);

  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [extracting, setExtracting] = useState<boolean>(false);
  const [aiNotes, setAiNotes] = useState<string | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [rows, setRows] = useState<EditableBillRow[]>([]);
  const [stockMode, setStockMode] = useState<CsvImportMode>('restock');

  // Active row receiving a barcode scan (via camera, HID, or manual entry)
  const [scanningRowId, setScanningRowId] = useState<string | null>(null);
  const [scanFlashTimestamp, setScanFlashTimestamp] = useState<number>(0);
  const [inlineManualScan, setInlineManualScan] = useState<string>('');

  const existingMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const product of existingProducts) {
      map.set(product.barcode, product);
    }
    return map;
  }, [existingProducts]);

  const scanningRow = useMemo(
    () => rows.find((r) => r.rowId === scanningRowId) ?? null,
    [rows, scanningRowId]
  );

  const assignBarcodeToRow = useCallback(
    (rowId: string, barcode: string) => {
      const cleaned = barcode.trim();
      if (!cleaned) return;
      setRows((prev) =>
        prev.map((row) => (row.rowId === rowId ? { ...row, barcode: cleaned } : row))
      );
      playScanSuccessBeep();
      setScanFlashTimestamp(Date.now());
      setScanningRowId(null);
      setInlineManualScan('');
      showToast('success', 'Barcode assigned', `Mapped ${cleaned} to invoice item.`);
    },
    [showToast]
  );

  useHardwareScanner({
    enabled: open && scanningRowId !== null,
    onScan: (code) => {
      if (scanningRowId) {
        assignBarcodeToRow(scanningRowId, code);
      }
    },
  });

  const readyRows = useMemo(
    () =>
      rows.filter(
        (r) =>
          VALID_BARCODE_RE.test(r.barcode.trim()) &&
          r.name.trim().length > 0 &&
          Number.isFinite(r.qty) &&
          r.qty >= 1 &&
          Number.isFinite(r.sellingPrice) &&
          r.sellingPrice >= 0
      ),
    [rows]
  );

  if (!open) return null;

  const handleClose = () => {
    setScanningRowId(null);
    onClose();
  };

  const handleBillPhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setExtracting(true);
    setAiError(null);
    setAiNotes(null);
    setScanningRowId(null);

    try {
      const compressed = await compressImageFile(file, 1400, 0.82);
      setPreviewUrl(compressed.previewUrl);

      const result = await extractSupplierBillFromImage(compressed);
      if (!result.ok) {
        setAiError(result.error);
        showToast('warning', 'AI Bill Scan unavailable', result.error);
        return;
      }

      const extractedRows: EditableBillRow[] = result.data.items.map((item) => ({
        rowId: createRowId(),
        barcode: '',
        name: item.name,
        brand: item.brand,
        packSize: item.packSize,
        category: item.category,
        qty: item.qty,
        mrp: item.mrp,
        sellingPrice: item.sellingPrice,
        gstRate: item.gstRate,
      }));

      setRows(extractedRows);
      setAiNotes(result.data.notes);
      showToast(
        'success',
        `Extracted ${extractedRows.length} items from bill`,
        'Scan or auto-generate barcodes, then save to inventory.'
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Could not process supplier bill image.';
      setAiError(msg);
      showToast('error', 'Bill image failed', msg);
    } finally {
      setExtracting(false);
    }
  };

  const handleAddManualRow = () => {
    setRows((prev) => [
      ...prev,
      {
        rowId: createRowId(),
        barcode: '',
        name: '',
        brand: '',
        packSize: '',
        category: 'Other',
        qty: 12,
        mrp: 0,
        sellingPrice: 0,
        gstRate: 12,
      },
    ]);
  };

  const updateRow = (rowId: string, patch: Partial<EditableBillRow>) => {
    setRows((prev) =>
      prev.map((row) => (row.rowId === rowId ? { ...row, ...patch } : row))
    );
  };

  const handleDeleteRow = (rowId: string) => {
    if (scanningRowId === rowId) {
      setScanningRowId(null);
    }
    setRows((prev) => prev.filter((row) => row.rowId !== rowId));
  };

  const handleGenerateRowBarcode = (rowId: string) => {
    const used = new Set<string>([
      ...existingProducts.map((p) => p.barcode),
      ...rows.map((r) => r.barcode.trim()).filter(Boolean),
    ]);
    let code = generateInternalEan13();
    while (used.has(code)) {
      code = generateInternalEan13();
    }
    updateRow(rowId, { barcode: code });
  };

  const handleAutoGenerateAllMissing = () => {
    const used = new Set<string>([
      ...existingProducts.map((p) => p.barcode),
      ...rows.map((r) => r.barcode.trim()).filter(Boolean),
    ]);
    setRows((prev) =>
      prev.map((row) => {
        if (VALID_BARCODE_RE.test(row.barcode.trim())) {
          return row;
        }
        let code = generateInternalEan13();
        while (used.has(code)) {
          code = generateInternalEan13();
        }
        used.add(code);
        return { ...row, barcode: code };
      })
    );
    showToast('info', 'Store barcodes generated', 'Assigned internal EAN-13 codes to rows without barcodes.');
  };

  const handleInlineManualScanSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!scanningRowId || !inlineManualScan.trim()) return;
    assignBarcodeToRow(scanningRowId, inlineManualScan);
  };

  const handleSaveAllToInventory = () => {
    if (readyRows.length === 0) return;

    const nowIso = new Date().toISOString();
    const mergedByBarcode = new Map<string, Product>();

    for (const row of readyRows) {
      const barcode = row.barcode.trim();
      const existing = mergedByBarcode.get(barcode) ?? existingMap.get(barcode);
      const safeMrp =
        row.mrp > 0 ? Math.round(row.mrp * 100) / 100 : Math.round(row.sellingPrice * 100) / 100;
      const safePrice =
        row.sellingPrice > 0
          ? Math.round(row.sellingPrice * 100) / 100
          : safeMrp;
      const safeQty = Math.max(1, Math.round(row.qty));

      if (existing) {
        const nextStock =
          stockMode === 'restock' ? existing.stockQty + safeQty : safeQty;
        mergedByBarcode.set(barcode, {
          ...existing,
          name: row.name.trim() || existing.name,
          brand: row.brand.trim() || existing.brand,
          packSize: row.packSize.trim() || existing.packSize,
          category: row.category || existing.category,
          mrp: safeMrp > 0 ? safeMrp : existing.mrp,
          price: safePrice > 0 ? safePrice : existing.price,
          gstRate: row.gstRate,
          stockQty: nextStock,
          updatedAt: nowIso,
        });
      } else {
        mergedByBarcode.set(barcode, {
          barcode,
          name: row.name.trim(),
          brand: row.brand.trim(),
          packSize: row.packSize.trim(),
          category: row.category,
          mrp: safeMrp,
          price: safePrice,
          gstRate: row.gstRate,
          stockQty: safeQty,
          lowStockThreshold: 5,
          updatedAt: nowIso,
        });
      }
    }

    const toSave = Array.from(mergedByBarcode.values());
    try {
      onBatchSaveProducts(toSave);
      showToast(
        'success',
        `Saved ${toSave.length} product${toSave.length === 1 ? '' : 's'} to inventory`,
        'Stock quantities and prices are now live on the POS Counter.'
      );
      setRows([]);
      setPreviewUrl(null);
      setAiNotes(null);
      setAiError(null);
      handleClose();
    } catch {
      showToast('error', 'Save failed', 'Could not save supplier bill products to storage.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="supplier-bill-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-2 backdrop-blur-xs sm:p-5"
    >
      <div className="flex max-h-[94vh] w-full max-w-[1260px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileScan aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="supplier-bill-modal-title"
                className="text-lg font-bold text-slate-900"
              >
                AI Purchase Bill Importer
              </h2>
              <p className="text-xs text-slate-500">
                Snap a wholesale supplier invoice photo to extract line items, map packet barcodes, and stock-inward all products in one batch.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close AI Purchase Bill modal"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5 sm:px-6">
          {/* Capture / Upload Bar */}
          <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3.5">
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Uploaded supplier invoice preview"
                  className="h-14 w-14 shrink-0 rounded-lg border border-slate-200 object-cover"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-indigo-600">
                  <Sparkles aria-hidden="true" className="h-6 w-6" />
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-slate-900">
                  Upload or Capture Wholesale Supplier Invoice
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  Powered by server-side Gemini Vision. Reads product names, quantities, MRP, and GST slabs automatically.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={billFileInputRef}
                id="supplier-bill-photo-input"
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleBillPhotoChange}
                className="sr-only"
              />
              <label
                htmlFor="supplier-bill-photo-input"
                className={`inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap ${
                  extracting ? 'pointer-events-none opacity-60' : ''
                }`}
              >
                {extracting ? (
                  <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
                ) : (
                  <Camera aria-hidden="true" className="h-4 w-4" />
                )}
                <span>{extracting ? 'Reading Invoice...' : 'Snap / Upload Bill Photo'}</span>
              </label>

              <button
                type="button"
                onClick={handleAddManualRow}
                data-testid="supplier-bill-add-row-btn"
                className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                <span>Add Row</span>
              </button>
            </div>
          </div>

          {/* AI Notes / Error Banners */}
          {aiNotes && (
            <div className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-900">
              <Sparkles aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" />
              <span>{aiNotes}</span>
            </div>
          )}

          {aiError && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>{aiError}</span>
            </div>
          )}

          {/* Inline Barcode Scanner Drawer when scanning for a specific row */}
          {scanningRow && (
            <div className="rounded-xl border-2 border-emerald-400 bg-emerald-50/40 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ScanLine aria-hidden="true" className="h-4 w-4 text-emerald-700" />
                  <p className="text-sm font-bold text-slate-900">
                    Scan Physical Packet Barcode for:{' '}
                    <span className="text-emerald-700">
                      {scanningRow.name || 'Selected Row'}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setScanningRowId(null)}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <X className="h-3.5 w-3.5" />
                  <span>Close Scanner</span>
                </button>
              </div>

              <div className="grid gap-4 lg:grid-cols-12">
                <div className="lg:col-span-7">
                  <BarcodeScannerPanel
                    onBarcodeDetected={(code) => assignBarcodeToRow(scanningRow.rowId, code)}
                    scanFlashTimestamp={scanFlashTimestamp}
                    hardwareReady
                  />
                </div>
                <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 lg:col-span-5">
                  <form onSubmit={handleInlineManualScanSubmit} className="space-y-2.5">
                    <label
                      htmlFor="supplier-row-manual-barcode"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Or Type / Paste Barcode
                    </label>
                    <input
                      id="supplier-row-manual-barcode"
                      type="text"
                      value={inlineManualScan}
                      onChange={(e) => setInlineManualScan(e.target.value)}
                      placeholder="e.g., 8901719110016"
                      className="h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700"
                    >
                      <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
                      <span>Assign Barcode</span>
                    </button>
                  </form>

                  <div className="border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => {
                        handleGenerateRowBarcode(scanningRow.rowId);
                        setScanningRowId(null);
                      }}
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                    >
                      <Wand2 aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Auto-Generate Store Barcode Instead</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Review Table Toolbar */}
          {rows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-700">
                  Existing SKU Match Mode:
                </span>
                <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setStockMode('restock')}
                    className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                      stockMode === 'restock'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Add Qty (Restock)
                  </button>
                  <button
                    type="button"
                    onClick={() => setStockMode('replace')}
                    className={`rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                      stockMode === 'replace'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Replace Qty
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleAutoGenerateAllMissing}
                data-testid="supplier-bill-autogen-all-btn"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
              >
                <Wand2 aria-hidden="true" className="h-3.5 w-3.5" />
                <span>Auto-Generate Missing Barcodes</span>
              </button>
            </div>
          )}

          {/* Editable Review Table */}
          {rows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50/50 px-6 py-12 text-center">
              <Barcode aria-hidden="true" className="mx-auto h-9 w-9 text-slate-300" />
              <p className="mt-3 text-sm font-semibold text-slate-900">
                No invoice items loaded yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Upload a distributor purchase bill photo above for AI extraction, or click &ldquo;Add Row&rdquo; to enter received wholesale stock manually.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-2 py-2.5 font-semibold">Product Name *</th>
                    <th className="px-2 py-2.5 font-semibold">Brand / Pack</th>
                    <th className="px-2 py-2.5 font-semibold">Category</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Qty</th>
                    <th className="px-2 py-2.5 text-right font-semibold">MRP (₹)</th>
                    <th className="px-2 py-2.5 text-right font-semibold">Price (₹)</th>
                    <th className="px-2 py-2.5 text-right font-semibold">GST</th>
                    <th className="px-2 py-2.5 font-semibold">Barcode *</th>
                    <th className="px-1.5 py-2.5 text-center font-semibold">Del</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {rows.map((row) => {
                    const trimmedBarcode = row.barcode.trim();
                    const barcodeValid = VALID_BARCODE_RE.test(trimmedBarcode);
                    const matchedExisting = barcodeValid
                      ? existingMap.get(trimmedBarcode)
                      : undefined;

                    return (
                      <tr
                        key={row.rowId}
                        className={
                          scanningRowId === row.rowId ? 'bg-emerald-50/60' : 'hover:bg-slate-50/60'
                        }
                      >
                        <td className="px-2 py-2">
                          <input
                            type="text"
                            aria-label="Product name"
                            value={row.name}
                            onChange={(e) => updateRow(row.rowId, { name: e.target.value })}
                            placeholder="Product name"
                            className="h-9 w-40 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex gap-1">
                            <input
                              type="text"
                              aria-label="Brand"
                              value={row.brand}
                              onChange={(e) => updateRow(row.rowId, { brand: e.target.value })}
                              placeholder="Brand"
                              className="h-9 w-20 rounded-lg border border-slate-200 px-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                            <input
                              type="text"
                              aria-label="Pack size"
                              value={row.packSize}
                              onChange={(e) => updateRow(row.rowId, { packSize: e.target.value })}
                              placeholder="200g"
                              className="h-9 w-14 rounded-lg border border-slate-200 px-1.5 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                            />
                          </div>
                        </td>
                        <td className="px-2 py-2">
                          <select
                            aria-label="Category"
                            value={row.category}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                category: e.target.value as ProductCategory,
                              })
                            }
                            className="h-9 w-32 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                          >
                            {PRODUCT_CATEGORIES.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            aria-label="Quantity received"
                            min={1}
                            value={row.qty}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                qty: Math.max(1, parseInt(e.target.value, 10) || 1),
                              })
                            }
                            className="h-9 w-14 rounded-lg border border-slate-200 px-1.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            aria-label="MRP"
                            min={0}
                            step="0.01"
                            value={row.mrp}
                            onChange={(e) => {
                              const nextMrp = Math.max(0, Number(e.target.value) || 0);
                              updateRow(row.rowId, {
                                mrp: nextMrp,
                                sellingPrice:
                                  row.sellingPrice === 0 || row.sellingPrice === row.mrp
                                    ? nextMrp
                                    : row.sellingPrice,
                              });
                            }}
                            className="h-9 w-16 rounded-lg border border-slate-200 px-1.5 text-right font-mono text-xs text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <input
                            type="number"
                            aria-label="Selling price"
                            min={0}
                            step="0.01"
                            value={row.sellingPrice}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                sellingPrice: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="h-9 w-16 rounded-lg border border-slate-200 px-1.5 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none"
                          />
                        </td>
                        <td className="px-2 py-2 text-right">
                          <select
                            aria-label="GST rate"
                            value={row.gstRate}
                            onChange={(e) =>
                              updateRow(row.rowId, {
                                gstRate: Number(e.target.value) as GstSlab,
                              })
                            }
                            className="h-9 w-14 rounded-lg border border-slate-200 bg-white px-1.5 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:outline-none"
                          >
                            {GST_SLABS.map((slab) => (
                              <option key={slab} value={slab}>
                                {slab}%
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-1">
                            <input
                              type="text"
                              aria-label="Barcode"
                              value={row.barcode}
                              onChange={(e) => updateRow(row.rowId, { barcode: e.target.value })}
                              placeholder="Scan / Auto"
                              className={`h-9 w-32 rounded-lg border px-2 font-mono text-xs tabular-nums focus:outline-none ${
                                barcodeValid
                                  ? 'border-emerald-300 bg-emerald-50/40 text-slate-900 focus:border-emerald-500'
                                  : 'border-amber-300 bg-amber-50/40 text-slate-900 focus:border-indigo-500'
                              }`}
                            />
                            <button
                              type="button"
                              onClick={() => setScanningRowId(row.rowId)}
                              title="Scan physical packet barcode"
                              className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                            >
                              <ScanLine aria-hidden="true" className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Scan</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleGenerateRowBarcode(row.rowId)}
                              title="Auto-Generate Store Barcode (EAN-13)"
                              aria-label={`Auto-generate store barcode for ${row.name || 'row'}`}
                              className="inline-flex h-9 items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 whitespace-nowrap"
                            >
                              <Wand2 aria-hidden="true" className="h-3.5 w-3.5" />
                              <span>Auto</span>
                            </button>
                          </div>
                          {matchedExisting && (
                            <p className="mt-1 font-mono text-[10px] text-indigo-700 tabular-nums">
                              Matches {matchedExisting.name} (Stock {matchedExisting.stockQty}{' '}
                              →{' '}
                              {stockMode === 'restock'
                                ? matchedExisting.stockQty + row.qty
                                : row.qty}
                              )
                            </p>
                          )}
                        </td>
                        <td className="px-1.5 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleDeleteRow(row.rowId)}
                            aria-label={`Remove ${row.name || 'row'}`}
                            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:px-6">
          <div className="text-xs text-slate-600">
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {readyRows.length}
            </span>{' '}
            of{' '}
            <span className="font-mono font-bold text-slate-900 tabular-nums">
              {rows.length}
            </span>{' '}
            row{rows.length === 1 ? '' : 's'} ready with valid barcodes
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleClose}
              className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={readyRows.length === 0}
              onClick={handleSaveAllToInventory}
              data-testid="supplier-bill-save-all-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
              <span>
                Save All to Inventory ({readyRows.length})
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
