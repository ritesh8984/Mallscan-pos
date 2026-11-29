import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
import {
  AlertTriangle,
  Camera,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import {
  GST_SLABS,
  PRODUCT_CATEGORIES,
  type ExtractedProductData,
  type GstSlab,
  type Product,
} from '../types/pos';
import {
  generateInternalEan13,
  isValidBarcode,
  isValidEan13,
} from '../services/barcodeUtils';
import {
  compressImageFile,
  extractProductFromLabelImage,
} from '../services/imageUtils';

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  initialBarcode?: string;
  existingBarcodes: readonly string[];
  onSave: (product: Product) => void;
  onClose: () => void;
}

interface FormState {
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  category: string;
  mrp: string;
  price: string;
  gstRate: GstSlab;
  stockQty: string;
  lowStockThreshold: string;
}

function buildInitialState(product: Product | null, initialBarcode?: string): FormState {
  if (product) {
    return {
      barcode: product.barcode,
      name: product.name,
      brand: product.brand,
      packSize: product.packSize,
      category: product.category,
      mrp: String(product.mrp),
      price: String(product.price),
      gstRate: product.gstRate,
      stockQty: String(product.stockQty),
      lowStockThreshold: String(product.lowStockThreshold),
    };
  }
  return {
    barcode: initialBarcode?.trim() ?? '',
    name: '',
    brand: '',
    packSize: '',
    category: PRODUCT_CATEGORIES[0],
    mrp: '',
    price: '',
    gstRate: 5,
    stockQty: '10',
    lowStockThreshold: '5',
  };
}

export function ProductFormModal({
  open,
  editingProduct,
  initialBarcode,
  existingBarcodes,
  onSave,
  onClose,
}: ProductFormModalProps) {
  const [form, setForm] = useState<FormState>(() =>
    buildInitialState(editingProduct, initialBarcode)
  );
  const [errors, setErrors] = useState<Partial<Record<keyof FormState, string>>>({});
  const [isExtractingAi, setIsExtractingAi] = useState<boolean>(false);
  const [aiPreviewUrl, setAiPreviewUrl] = useState<string | null>(null);
  const [aiExtracted, setAiExtracted] = useState<ExtractedProductData | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const aiFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setForm(buildInitialState(editingProduct, initialBarcode));
      setErrors({});
      setIsExtractingAi(false);
      setAiPreviewUrl(null);
      setAiExtracted(null);
      setAiError(null);
    }
  }, [open, editingProduct, initialBarcode]);

  if (!open) {
    return null;
  }

  const isEditing = editingProduct !== null;
  const trimmedBarcodePreview = form.barcode.trim();
  const hasNonStandardEan13 =
    /^\d{13}$/.test(trimmedBarcodePreview) && !isValidEan13(trimmedBarcodePreview);
  const parsedMrp = Number(form.mrp);
  const parsedPrice = Number(form.price);
  const priceExceedsMrp =
    form.mrp.trim() !== '' &&
    form.price.trim() !== '' &&
    Number.isFinite(parsedMrp) &&
    Number.isFinite(parsedPrice) &&
    parsedPrice > parsedMrp;

  const handleGenerateBarcode = () => {
    let generated = generateInternalEan13();
    let attempts = 0;
    while (existingBarcodes.includes(generated) && attempts < 10) {
      generated = generateInternalEan13();
      attempts += 1;
    }
    setForm((prev) => ({ ...prev, barcode: generated }));
    setErrors((prev) => ({ ...prev, barcode: undefined }));
  };

  const handleAiLabelPhotoChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) {
      return;
    }

    setIsExtractingAi(true);
    setAiError(null);
    setAiExtracted(null);

    try {
      const compressed = await compressImageFile(file, 1024, 0.78);
      setAiPreviewUrl(compressed.previewUrl);

      const response = await extractProductFromLabelImage(form.barcode, compressed);
      if (!response.ok) {
        setAiError(response.error);
        return;
      }

      const data = response.data;
      setAiExtracted(data);
      setForm((prev) => ({
        ...prev,
        name: data.name || prev.name,
        brand: data.brand || prev.brand,
        packSize: data.packSize || prev.packSize,
        category: data.category,
        mrp: data.mrp > 0 ? String(data.mrp) : prev.mrp,
        price: data.mrp > 0 ? String(data.mrp) : prev.price,
        gstRate: data.suggestedGstRate,
      }));
      setErrors((prev) => ({
        ...prev,
        name: undefined,
        mrp: undefined,
        price: undefined,
      }));

      if (data.mrp === 0) {
        setAiError(
          data.notes || 'MRP not visible in photo — please enter MRP and selling price manually.'
        );
      }
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Could not read label photo. Please enter details manually.'
      );
    } finally {
      setIsExtractingAi(false);
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Partial<Record<keyof FormState, string>> = {};

    const trimmedBarcode = form.barcode.trim();
    const isCode128Compatible = /^[A-Za-z0-9\-_.]{6,24}$/.test(trimmedBarcode);
    if (!trimmedBarcode) {
      nextErrors.barcode = 'Barcode is required.';
    } else if (!isValidBarcode(trimmedBarcode) && !isCode128Compatible) {
      nextErrors.barcode =
        'Enter a valid EAN-13, EAN-8, UPC-A, or 6–24 char alphanumeric Code-128.';
    } else if (!isEditing && existingBarcodes.includes(trimmedBarcode)) {
      nextErrors.barcode = 'A product with this barcode already exists in inventory.';
    }

    if (form.name.trim().length < 2) {
      nextErrors.name = 'Product name must be at least 2 characters.';
    }

    const mrpVal = Number(form.mrp);
    if (form.mrp.trim() === '' || !Number.isFinite(mrpVal) || mrpVal < 0) {
      nextErrors.mrp = 'Enter a valid non-negative MRP.';
    }

    const priceVal = Number(form.price);
    if (form.price.trim() === '' || !Number.isFinite(priceVal) || priceVal < 0) {
      nextErrors.price = 'Enter a valid non-negative selling price.';
    }

    const stockVal = Number(form.stockQty);
    if (
      form.stockQty.trim() === '' ||
      !Number.isFinite(stockVal) ||
      !Number.isInteger(stockVal) ||
      stockVal < 0
    ) {
      nextErrors.stockQty = 'Stock must be a whole number (0 or more).';
    }

    const thresholdVal = Number(form.lowStockThreshold);
    if (
      form.lowStockThreshold.trim() === '' ||
      !Number.isFinite(thresholdVal) ||
      !Number.isInteger(thresholdVal) ||
      thresholdVal < 0
    ) {
      nextErrors.lowStockThreshold = 'Threshold must be a whole number (0 or more).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    onSave({
      barcode: trimmedBarcode,
      name: form.name.trim(),
      brand: form.brand.trim(),
      packSize: form.packSize.trim(),
      category: form.category,
      mrp: Math.round(mrpVal * 100) / 100,
      price: Math.round(priceVal * 100) / 100,
      gstRate: form.gstRate,
      stockQty: stockVal,
      lowStockThreshold: thresholdVal,
      updatedAt: new Date().toISOString(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="product-modal-title"
    >
      <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2 id="product-modal-title" className="text-lg font-semibold text-slate-900">
              {isEditing ? 'Edit Product' : 'Add New Product'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              {isEditing
                ? 'Update pricing, GST slab, or stock levels for this SKU.'
                : 'Add a packaged item or generate an internal store barcode.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product form"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="overflow-y-auto px-6 py-5" noValidate>
          <div className="space-y-4">
            {/* Phase 3 Bonus Reuse: Auto-Fill from Label Photo (AI) */}
            <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  {aiPreviewUrl ? (
                    <img
                      src={aiPreviewUrl}
                      alt="Uploaded label preview"
                      className="h-11 w-11 shrink-0 rounded-lg border border-indigo-200 bg-white object-cover"
                    />
                  ) : (
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                      <Camera aria-hidden="true" className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900">
                      AI Label Reader (Gemini Vision)
                    </p>
                    <p className="text-xs text-slate-600">
                      Extract name, brand, pack size, GST &amp; MRP from a photo.
                    </p>
                  </div>
                </div>

                <input
                  ref={aiFileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={(e) => void handleAiLabelPhotoChange(e)}
                  aria-label="Upload label photo for AI auto-fill"
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isExtractingAi}
                  onClick={() => aiFileInputRef.current?.click()}
                  className="inline-flex h-10 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-indigo-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap disabled:opacity-60"
                >
                  {isExtractingAi ? (
                    <>
                      <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                      <span>Reading Label...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
                      <span>Auto-Fill from Label Photo (AI)</span>
                    </>
                  )}
                </button>
              </div>

              {!isExtractingAi && aiExtracted && (
                <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                  <span
                    className={`rounded border px-2 py-0.5 font-semibold ${
                      aiExtracted.confidence === 'high'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : aiExtracted.confidence === 'medium'
                          ? 'border-amber-200 bg-amber-50 text-amber-800'
                          : 'border-rose-200 bg-rose-50 text-rose-700'
                    }`}
                  >
                    {aiExtracted.confidence === 'high'
                      ? 'High Confidence'
                      : aiExtracted.confidence === 'medium'
                        ? 'Medium Confidence'
                        : 'Low Confidence'}
                  </span>
                  <span className="text-slate-700">{aiExtracted.notes}</span>
                </div>
              )}

              {!isExtractingAi && aiError && (
                <div className="mt-2.5 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                  <AlertTriangle
                    aria-hidden="true"
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600"
                  />
                  <span>{aiError}</span>
                </div>
              )}
            </div>

            {/* Barcode Field */}
            <div>
              <label
                htmlFor="product-barcode"
                className="block text-sm font-medium text-slate-700"
              >
                Barcode (EAN-13 / EAN-8 / UPC-A / Code-128) <span className="text-rose-600">*</span>
              </label>
              <div className="mt-1.5 flex flex-col gap-2 sm:flex-row">
                <input
                  id="product-barcode"
                  type="text"
                  value={form.barcode}
                  disabled={isEditing}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, barcode: e.target.value }));
                    setErrors((prev) => ({ ...prev, barcode: undefined }));
                  }}
                  placeholder="e.g. 8901058851427"
                  className="h-11 flex-1 rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20 disabled:bg-slate-100 disabled:text-slate-500"
                />
                {!isEditing && (
                  <button
                    type="button"
                    onClick={handleGenerateBarcode}
                    className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3.5 text-sm font-medium text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap"
                  >
                    <Sparkles aria-hidden="true" className="h-4 w-4" />
                    <span>Generate Barcode</span>
                  </button>
                )}
              </div>
              {errors.barcode ? (
                <p className="mt-1 text-xs font-medium text-rose-600">{errors.barcode}</p>
              ) : hasNonStandardEan13 ? (
                <p className="mt-1 text-xs text-amber-700">
                  Non-standard EAN-13 check digit — will be stored and printed as Code-128.
                </p>
              ) : null}
            </div>

            {/* Name */}
            <div>
              <label
                htmlFor="product-name"
                className="block text-sm font-medium text-slate-700"
              >
                Product Name <span className="text-rose-600">*</span>
              </label>
              <input
                id="product-name"
                type="text"
                value={form.name}
                onChange={(e) => {
                  setForm((prev) => ({ ...prev, name: e.target.value }));
                  setErrors((prev) => ({ ...prev, name: undefined }));
                }}
                placeholder="e.g. Amul Pasteurised Butter"
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              />
              {errors.name && (
                <p className="mt-1 text-xs font-medium text-rose-600">{errors.name}</p>
              )}
            </div>

            {/* Brand & Pack Size */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="product-brand"
                  className="block text-sm font-medium text-slate-700"
                >
                  Brand
                </label>
                <input
                  id="product-brand"
                  type="text"
                  value={form.brand}
                  onChange={(e) => setForm((prev) => ({ ...prev, brand: e.target.value }))}
                  placeholder="e.g. Amul"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
              </div>
              <div>
                <label
                  htmlFor="product-packsize"
                  className="block text-sm font-medium text-slate-700"
                >
                  Pack Size / Weight
                </label>
                <input
                  id="product-packsize"
                  type="text"
                  value={form.packSize}
                  onChange={(e) => setForm((prev) => ({ ...prev, packSize: e.target.value }))}
                  placeholder="e.g. 100g, 1L, 500ml"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
              </div>
            </div>

            {/* Category */}
            <div>
              <label
                htmlFor="product-category"
                className="block text-sm font-medium text-slate-700"
              >
                Category
              </label>
              <select
                id="product-category"
                value={form.category}
                onChange={(e) => setForm((prev) => ({ ...prev, category: e.target.value }))}
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              >
                {PRODUCT_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>

            {/* MRP & Selling Price */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="product-mrp"
                  className="block text-sm font-medium text-slate-700"
                >
                  MRP (₹) <span className="text-rose-600">*</span>
                </label>
                <input
                  id="product-mrp"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.mrp}
                  onChange={(e) => {
                    const nextMrp = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      mrp: nextMrp,
                      price: !isEditing && prev.price === '' ? nextMrp : prev.price,
                    }));
                    setErrors((prev) => ({ ...prev, mrp: undefined }));
                  }}
                  placeholder="0.00"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.mrp && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.mrp}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="product-price"
                  className="block text-sm font-medium text-slate-700"
                >
                  Selling Price (₹) <span className="text-rose-600">*</span>
                </label>
                <input
                  id="product-price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.price}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, price: e.target.value }));
                    setErrors((prev) => ({ ...prev, price: undefined }));
                  }}
                  placeholder="0.00"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.price && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.price}</p>
                )}
              </div>
            </div>

            {priceExceedsMrp && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Selling price is higher than printed MRP. Verify before saving — packaged retail items in India normally sell at or below MRP.
                </span>
              </div>
            )}

            {/* GST Slab Buttons */}
            <div>
              <span className="block text-sm font-medium text-slate-700">GST Slab</span>
              <div className="mt-1.5 grid grid-cols-4 gap-2" role="group" aria-label="GST Slab">
                {GST_SLABS.map((slab) => {
                  const selected = form.gstRate === slab;
                  return (
                    <button
                      key={slab}
                      type="button"
                      onClick={() => setForm((prev) => ({ ...prev, gstRate: slab }))}
                      aria-pressed={selected}
                      className={`h-11 rounded-lg border font-mono text-sm font-semibold tabular-nums transition-colors ${
                        selected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {slab}%
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Stock Qty & Low-Stock Threshold */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="product-stock"
                  className="block text-sm font-medium text-slate-700"
                >
                  Stock Quantity <span className="text-rose-600">*</span>
                </label>
                <input
                  id="product-stock"
                  type="number"
                  step="1"
                  min="0"
                  value={form.stockQty}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, stockQty: e.target.value }));
                    setErrors((prev) => ({ ...prev, stockQty: undefined }));
                  }}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.stockQty && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.stockQty}</p>
                )}
              </div>

              <div>
                <label
                  htmlFor="product-threshold"
                  className="block text-sm font-medium text-slate-700"
                >
                  Low Stock Alert At
                </label>
                <input
                  id="product-threshold"
                  type="number"
                  step="1"
                  min="0"
                  value={form.lowStockThreshold}
                  onChange={(e) => {
                    setForm((prev) => ({ ...prev, lowStockThreshold: e.target.value }));
                    setErrors((prev) => ({ ...prev, lowStockThreshold: undefined }));
                  }}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.lowStockThreshold && (
                  <p className="mt-1 text-xs font-medium text-rose-600">
                    {errors.lowStockThreshold}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="mt-6 flex items-center justify-end gap-3 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="inline-flex h-11 items-center justify-center rounded-lg bg-indigo-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
            >
              {isEditing ? 'Save Changes' : 'Add Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
