import {
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import type { CsvImportMode, CsvParseResult, Product } from '../types/pos';
import {
  buildCsvImportPlan,
  downloadCsvTemplate,
  parseInventoryCsv,
} from '../services/csvInventoryService';
import { formatINR } from '../services/barcodeUtils';
import { useToast } from './ToastProvider';

interface CsvImportModalProps {
  open: boolean;
  existingProducts: readonly Product[];
  onBatchSaveProducts: (products: readonly Product[]) => void;
  onClose: () => void;
}

export function CsvImportModal({
  open,
  existingProducts,
  onBatchSaveProducts,
  onClose,
}: CsvImportModalProps) {
  const { showToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [fileName, setFileName] = useState<string>('');
  const [parseResult, setParseResult] = useState<CsvParseResult | null>(null);
  const [importMode, setImportMode] = useState<CsvImportMode>('restock');
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [readError, setReadError] = useState<string | null>(null);

  const existingMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of existingProducts) {
      map.set(p.barcode, p);
    }
    return map;
  }, [existingProducts]);

  const importPlan = useMemo(() => {
    if (!parseResult) return null;
    return buildCsvImportPlan(parseResult.validRows, existingProducts, importMode);
  }, [parseResult, existingProducts, importMode]);

  if (!open) return null;

  const resetUpload = () => {
    setFileName('');
    setParseResult(null);
    setReadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    resetUpload();
    onClose();
  };

  const processCsvFile = async (file: File) => {
    setReadError(null);
    const isLikelyCsv =
      file.name.toLowerCase().endsWith('.csv') ||
      file.type.includes('csv') ||
      file.type === 'text/plain';

    if (!isLikelyCsv) {
      setReadError('Please select a valid .csv spreadsheet file.');
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setReadError('CSV file is too large (max 5 MB). Please split into smaller batches.');
      return;
    }

    try {
      const text = await file.text();
      const result = parseInventoryCsv(text);
      setFileName(file.name);
      setParseResult(result);
    } catch {
      setReadError('Could not read the selected CSV file. Please check file permissions and try again.');
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void processCsvFile(file);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void processCsvFile(file);
    }
  };

  const handleDownloadTemplate = () => {
    try {
      downloadCsvTemplate();
      showToast(
        'success',
        'Sample CSV downloaded',
        'mallscan-inventory-template.csv is ready to edit or test-upload.'
      );
    } catch {
      showToast('error', 'Download failed', 'Could not download sample CSV template.');
    }
  };

  const handleCommitImport = () => {
    if (!importPlan || importPlan.productsToUpsert.length === 0) {
      return;
    }
    try {
      onBatchSaveProducts(importPlan.productsToUpsert);
      const summaryParts: string[] = [];
      if (importPlan.newCount > 0) {
        summaryParts.push(`${importPlan.newCount} new SKU${importPlan.newCount === 1 ? '' : 's'} added`);
      }
      if (importPlan.updateCount > 0) {
        summaryParts.push(
          `${importPlan.updateCount} existing SKU${importPlan.updateCount === 1 ? '' : 's'} ${importMode === 'restock' ? 'restocked' : 'updated'}`
        );
      }
      showToast(
        'success',
        `Imported ${importPlan.productsToUpsert.length} products`,
        summaryParts.join(' · ')
      );
      handleClose();
    } catch {
      showToast(
        'error',
        'Bulk import failed',
        'Could not save CSV products to browser storage.'
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="csv-import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3 backdrop-blur-xs sm:p-6"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
              <FileSpreadsheet aria-hidden="true" className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="csv-import-modal-title"
                className="text-lg font-bold text-slate-900"
              >
                Bulk CSV Catalog Import
              </h2>
              <p className="text-xs text-slate-500">
                Upload distributor price sheets or Excel CSV exports to add or restock hundreds of SKUs at once.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close CSV import modal"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          {/* Step 1: Upload or Download Template */}
          {!parseResult ? (
            <div className="space-y-5">
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Step 1 — Use the MallScan CSV Column Format
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Headers:{' '}
                    <span className="font-mono text-[11px] text-slate-800">
                      barcode,name,brand,packSize,category,mrp,price,gstRate,stockQty
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-100 whitespace-nowrap"
                >
                  <Download aria-hidden="true" className="h-4 w-4 text-indigo-600" />
                  <span>Download Sample CSV</span>
                </button>
              </div>

              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors ${
                  isDragging
                    ? 'border-indigo-500 bg-indigo-50/60'
                    : 'border-slate-300 bg-slate-50/50 hover:border-indigo-400 hover:bg-slate-50'
                }`}
              >
                <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-indigo-600 shadow-xs ring-1 ring-slate-200">
                  <Upload aria-hidden="true" className="h-6 w-6" />
                </div>
                <p className="mt-4 text-sm font-semibold text-slate-900">
                  Drop your distributor .csv file here
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Supports quoted commas, Indian GST slabs (0%, 5%, 12%, 18%), and automatic restock merging.
                </p>

                <input
                  ref={fileInputRef}
                  id="csv-inventory-file-input"
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="sr-only"
                />
                <label
                  htmlFor="csv-inventory-file-input"
                  className="mt-5 inline-flex h-11 cursor-pointer items-center gap-2 rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
                >
                  <Upload aria-hidden="true" className="h-4 w-4" />
                  <span>Choose CSV File</span>
                </label>
              </div>

              {readError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-800"
                >
                  <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                  <span>{readError}</span>
                </div>
              )}
            </div>
          ) : (
            /* Step 2: Preview & Conflict Mode */
            <div className="space-y-5">
              {/* File banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
                <div className="flex items-center gap-2.5">
                  <FileSpreadsheet aria-hidden="true" className="h-4 w-4 text-indigo-600" />
                  <span className="text-sm font-semibold text-slate-900">{fileName}</span>
                  <span className="font-mono text-xs text-slate-500 tabular-nums">
                    ({parseResult.totalDataRows} rows)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={resetUpload}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Upload Another CSV</span>
                </button>
              </div>

              {/* Preview KPI Counts */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                  <p className="text-xs font-medium text-emerald-800">New SKUs to Add</p>
                  <p
                    data-testid="csv-new-count"
                    className="mt-1 font-mono text-2xl font-bold text-emerald-700 tabular-nums"
                  >
                    {importPlan?.newCount ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3.5">
                  <p className="text-xs font-medium text-indigo-800">Existing SKUs to Update</p>
                  <p
                    data-testid="csv-update-count"
                    className="mt-1 font-mono text-2xl font-bold text-indigo-700 tabular-nums"
                  >
                    {importPlan?.updateCount ?? 0}
                  </p>
                </div>
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3.5">
                  <p className="text-xs font-medium text-rose-800">Invalid Rows</p>
                  <p
                    data-testid="csv-error-count"
                    className="mt-1 font-mono text-2xl font-bold text-rose-700 tabular-nums"
                  >
                    {parseResult.errorRows.length}
                  </p>
                </div>
              </div>

              {/* Conflict Handling Toggle */}
              {(importPlan?.updateCount ?? 0) > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    Existing Barcode Stock Handling
                  </p>
                  <div className="mt-2.5 grid gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setImportMode('restock')}
                      aria-pressed={importMode === 'restock'}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                        importMode === 'restock'
                          ? 'border-emerald-600 bg-emerald-50/60 ring-1 ring-emerald-600'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2
                        aria-hidden="true"
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          importMode === 'restock' ? 'text-emerald-600' : 'text-slate-300'
                        }`}
                      />
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          Add imported stock to existing stock (Restock GRN)
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Recommended when receiving a new supplier delivery.
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setImportMode('replace')}
                      aria-pressed={importMode === 'replace'}
                      className={`flex items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                        importMode === 'replace'
                          ? 'border-indigo-600 bg-indigo-50/60 ring-1 ring-indigo-600'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <CheckCircle2
                        aria-hidden="true"
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          importMode === 'replace' ? 'text-indigo-600' : 'text-slate-300'
                        }`}
                      />
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          Replace existing stock count
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600">
                          Use during full physical stocktake or catalog reset.
                        </p>
                      </div>
                    </button>
                  </div>
                </div>
              )}

              {/* Invalid Rows Report */}
              {parseResult.errorRows.length > 0 && (
                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-rose-800">
                    <AlertCircle aria-hidden="true" className="h-4 w-4 shrink-0" />
                    <span>
                      {parseResult.errorRows.length} row
                      {parseResult.errorRows.length === 1 ? '' : 's'} skipped due to validation errors
                    </span>
                  </div>
                  <ul className="mt-2.5 max-h-36 space-y-1.5 overflow-y-auto text-xs text-rose-900">
                    {parseResult.errorRows.map((err) => (
                      <li
                        key={`${err.rowNumber}-${err.barcode}`}
                        className="rounded-lg bg-white/80 px-3 py-2 ring-1 ring-rose-200/70"
                      >
                        <span className="font-mono font-semibold tabular-nums">
                          Row {err.rowNumber}
                        </span>
                        {err.barcode ? (
                          <span className="ml-1.5 font-mono text-slate-600">({err.barcode})</span>
                        ) : null}
                        : {err.reasons.join('; ')}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Valid Rows Preview Table */}
              {parseResult.validRows.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-200">
                  <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-semibold text-slate-700">
                    Valid Products Preview ({parseResult.validRows.length})
                  </div>
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="sticky top-0 bg-slate-50 text-slate-600">
                        <tr className="border-b border-slate-200">
                          <th className="px-3 py-2.5 font-semibold">Action</th>
                          <th className="px-3 py-2.5 font-semibold">Barcode</th>
                          <th className="px-3 py-2.5 font-semibold">Product</th>
                          <th className="px-3 py-2.5 text-right font-semibold">MRP / Price</th>
                          <th className="px-3 py-2.5 text-right font-semibold">GST</th>
                          <th className="px-3 py-2.5 text-right font-semibold">Stock Result</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {parseResult.validRows.map((row) => {
                          const existing = existingMap.get(row.barcode);
                          const finalStock = existing
                            ? importMode === 'restock'
                              ? existing.stockQty + row.stockQty
                              : row.stockQty
                            : row.stockQty;
                          return (
                            <tr key={row.barcode}>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                {existing ? (
                                  <span className="inline-flex rounded-md bg-indigo-50 px-2 py-0.5 font-semibold text-indigo-700">
                                    Update
                                  </span>
                                ) : (
                                  <span className="inline-flex rounded-md bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                                    New SKU
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                                {row.barcode}
                              </td>
                              <td className="px-3 py-2.5">
                                <p className="font-semibold text-slate-900">{row.name}</p>
                                <p className="text-[11px] text-slate-500">
                                  {[row.brand, row.packSize, row.category]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                <span className="font-semibold text-slate-900">
                                  {formatINR(row.price)}
                                </span>
                                {row.price < row.mrp && (
                                  <span className="ml-1.5 text-[11px] text-slate-400 line-through">
                                    {formatINR(row.mrp)}
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                                {row.gstRate}%
                              </td>
                              <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                                {existing ? (
                                  <span className="font-semibold text-slate-900">
                                    {existing.stockQty} → {finalStock}
                                    {importMode === 'restock' && (
                                      <span className="ml-1 text-emerald-600">
                                        (+{row.stockQty})
                                      </span>
                                    )}
                                  </span>
                                ) : (
                                  <span className="font-semibold text-emerald-700">
                                    +{row.stockQty}
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-5 py-4 sm:px-6">
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Cancel
          </button>

          {parseResult && (
            <button
              type="button"
              disabled={!importPlan || importPlan.productsToUpsert.length === 0}
              onClick={handleCommitImport}
              data-testid="csv-confirm-import-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 aria-hidden="true" className="h-4 w-4" />
              <span>
                Import {importPlan?.productsToUpsert.length ?? 0} Valid Product
                {(importPlan?.productsToUpsert.length ?? 0) === 1 ? '' : 's'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
