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
  CheckCircle2,
  Loader2,
  PackagePlus,
  Search,
  Sparkles,
  Upload,
  WifiOff,
  X,
} from 'lucide-react';
import {
  GST_SLABS,
  PRODUCT_CATEGORIES,
  type ExtractedProductData,
  type ExtractionConfidence,
  type GstSlab,
  type Product,
  type ProductCategory,
} from '../types/pos';
import {
  compressImageFile,
  extractProductFromLabelImage,
} from '../services/imageUtils';
import { lookupOpenFoodFacts } from '../services/openFoodFactsService';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface UnknownProductModalProps {
  barcode: string | null;
  onSaveAndAdd: (product: Product) => void;
  onClose: () => void;
}

type OffLookupStatus = 'checking' | 'matched' | 'not_found' | 'offline';

interface ResolverFormState {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  mrp: string;
  price: string;
  gstRate: GstSlab;
  stockQty: string;
}

function createEmptyForm(): ResolverFormState {
  return {
    name: '',
    brand: '',
    packSize: '',
    category: 'Other',
    mrp: '',
    price: '',
    gstRate: 5,
    stockQty: '10',
  };
}

function getConfidenceBadge(confidence: ExtractionConfidence): {
  label: string;
  classes: string;
} {
  switch (confidence) {
    case 'high':
      return {
        label: 'High Confidence',
        classes: 'border-emerald-200 bg-emerald-50 text-emerald-700',
      };
    case 'medium':
      return {
        label: 'Medium Confidence',
        classes: 'border-amber-200 bg-amber-50 text-amber-800',
      };
    case 'low':
    default:
      return {
        label: 'Low Confidence',
        classes: 'border-rose-200 bg-rose-50 text-rose-700',
      };
  }
}

export function UnknownProductModal({
  barcode,
  onSaveAndAdd,
  onClose,
}: UnknownProductModalProps) {
  const isOnline = useOnlineStatus();
  const [form, setForm] = useState<ResolverFormState>(createEmptyForm);
  const [errors, setErrors] = useState<Partial<Record<keyof ResolverFormState, string>>>({});
  const [offStatus, setOffStatus] = useState<OffLookupStatus>('checking');

  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [isExtracting, setIsExtracting] = useState<boolean>(false);
  const [aiResult, setAiResult] = useState<ExtractedProductData | null>(null);
  const [aiWarning, setAiWarning] = useState<string | null>(null);
  const [priceHighlighted, setPriceHighlighted] = useState<boolean>(false);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const sellingPriceInputRef = useRef<HTMLInputElement | null>(null);
  const userTouchedFormRef = useRef<boolean>(false);

  // Reset state and trigger Tier-2 OpenFoodFacts background lookup whenever barcode opens
  useEffect(() => {
    if (!barcode) {
      return;
    }

    let cancelled = false;
    userTouchedFormRef.current = false;
    setForm(createEmptyForm());
    setErrors({});
    setOffStatus('checking');
    setPhotoPreviewUrl(null);
    setIsExtracting(false);
    setAiResult(null);
    setAiWarning(null);
    setPriceHighlighted(false);

    if (!isOnline) {
      setOffStatus('offline');
      return () => {
        cancelled = true;
      };
    }

    void lookupOpenFoodFacts(barcode).then((match) => {
      if (cancelled) return;
      if (match) {
        setOffStatus('matched');
        setForm((prev) => {
          // Never overwrite fields already entered by the cashier or filled by Gemini Vision
          if (userTouchedFormRef.current) {
            return {
              ...prev,
              name: prev.name || match.name,
              brand: prev.brand || match.brand,
              packSize: prev.packSize || match.packSize,
              category: prev.category === 'Other' ? match.category : prev.category,
            };
          }
          return {
            ...prev,
            name: match.name,
            brand: match.brand,
            packSize: match.packSize,
            category: match.category,
          };
        });
      } else {
        setOffStatus('not_found');
      }
    });

    return () => {
      cancelled = true;
    };
  }, [barcode, isOnline]);

  // Escape key closes modal safely (unless actively uploading)
  useEffect(() => {
    if (!barcode) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isExtracting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [barcode, isExtracting, onClose]);

  if (!barcode) {
    return null;
  }

  const handleImageFileSelected = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Allow selecting the same file again on retry
    event.target.value = '';
    if (!file) {
      return;
    }

    setIsExtracting(true);
    setAiWarning(null);
    setAiResult(null);

    try {
      const compressed = await compressImageFile(file, 1024, 0.78);
      setPhotoPreviewUrl(compressed.previewUrl);

      const response = await extractProductFromLabelImage(barcode, compressed);
      if (!response.ok) {
        setAiWarning(response.error);
        return;
      }

      const extracted = response.data;
      userTouchedFormRef.current = true;
      setAiResult(extracted);

      setForm((prev) => {
        const nextMrp = extracted.mrp > 0 ? String(extracted.mrp) : prev.mrp;
        const nextPrice = extracted.mrp > 0 ? String(extracted.mrp) : prev.price;
        return {
          ...prev,
          name: extracted.name || prev.name,
          brand: extracted.brand || prev.brand,
          packSize: extracted.packSize || prev.packSize,
          category: extracted.category,
          mrp: nextMrp,
          price: nextPrice,
          gstRate: extracted.suggestedGstRate,
        };
      });

      setErrors({});

      if (extracted.mrp > 0) {
        setPriceHighlighted(true);
        window.setTimeout(() => {
          sellingPriceInputRef.current?.focus();
          sellingPriceInputRef.current?.select();
        }, 60);
      } else {
        setAiWarning(
          extracted.notes ||
            'MRP was not clearly visible in the photo. Please enter MRP and Selling Price manually below.'
        );
      }
    } catch (err) {
      setAiWarning(
        err instanceof Error
          ? err.message
          : 'Could not process the selected photo. Please enter product details manually.'
      );
    } finally {
      setIsExtracting(false);
    }
  };

  const parsedMrp = Number(form.mrp);
  const parsedPrice = Number(form.price);
  const priceExceedsMrp =
    form.mrp.trim() !== '' &&
    form.price.trim() !== '' &&
    Number.isFinite(parsedMrp) &&
    parsedMrp > 0 &&
    Number.isFinite(parsedPrice) &&
    parsedPrice > parsedMrp;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors: Partial<Record<keyof ResolverFormState, string>> = {};

    if (form.name.trim().length < 2) {
      nextErrors.name = 'Enter a product name (at least 2 characters).';
    }

    const priceVal = Number(form.price);
    if (form.price.trim() === '' || !Number.isFinite(priceVal) || priceVal < 0) {
      nextErrors.price = 'Enter a valid non-negative selling price.';
    }

    const mrpRaw = form.mrp.trim() === '' ? priceVal : Number(form.mrp);
    if (!Number.isFinite(mrpRaw) || mrpRaw < 0) {
      nextErrors.mrp = 'Enter a valid non-negative MRP.';
    }

    const stockVal = Number(form.stockQty);
    if (
      form.stockQty.trim() === '' ||
      !Number.isFinite(stockVal) ||
      !Number.isInteger(stockVal) ||
      stockVal < 0
    ) {
      nextErrors.stockQty = 'Initial stock must be a whole number (0 or more).';
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    const cleanPrice = Math.round(priceVal * 100) / 100;
    const cleanMrp = Math.round((Number.isFinite(mrpRaw) ? mrpRaw : cleanPrice) * 100) / 100;

    onSaveAndAdd({
      barcode: barcode.trim(),
      name: form.name.trim(),
      brand: form.brand.trim(),
      packSize: form.packSize.trim(),
      category: form.category,
      mrp: cleanMrp,
      price: cleanPrice,
      gstRate: form.gstRate,
      stockQty: stockVal,
      lowStockThreshold: 5,
      updatedAt: new Date().toISOString(),
    });
  };

  const confidenceBadge = aiResult ? getConfidenceBadge(aiResult.confidence) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-3 sm:p-4 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="unknown-product-modal-title"
    >
      <div className="flex max-h-[94vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        {/* Header: Unrecognized Barcode + Live OpenFoodFacts Status */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:px-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2
                id="unknown-product-modal-title"
                className="text-base font-semibold text-slate-900 sm:text-lg"
              >
                Unknown Product — Quick Add
              </h2>
              <span
                data-testid="unknown-barcode-value"
                className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 font-mono text-xs font-bold text-slate-900 tabular-nums"
              >
                {barcode}
              </span>
            </div>

            {/* Live OpenFoodFacts Status Indicator */}
            <div className="mt-2 flex items-center gap-2" data-testid="off-status-pill">
              {offStatus === 'checking' && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-medium text-indigo-700">
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  <span>Checking OpenFoodFacts...</span>
                </span>
              )}
              {offStatus === 'matched' && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                  <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
                  <span>Matched via OpenFoodFacts — verify MRP below</span>
                </span>
              )}
              {offStatus === 'not_found' && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600">
                  <Search aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  <span>Not in OpenFoodFacts — Snap label with AI</span>
                </span>
              )}
              {offStatus === 'offline' && (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                  <WifiOff aria-hidden="true" className="h-3.5 w-3.5 text-amber-600" />
                  <span>Offline — OpenFoodFacts lookup skipped</span>
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isExtracting}
            aria-label="Close unknown product resolver"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto px-5 py-3.5 sm:px-6 sm:py-4">
          {/* Primary AI Snap-to-Add Section (Indigo Theme) */}
          <div className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white">
                  <Sparkles aria-hidden="true" className="h-5 w-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    AI Snap-to-Add (Gemini Vision)
                  </h3>
                  <p className="mt-0.5 text-xs leading-5 text-slate-600">
                    Snap or upload the product front or back MRP label to auto-fill Name, Brand, Pack Size, GST, and ₹ MRP.
                  </p>
                </div>
              </div>

              {photoPreviewUrl && (
                <img
                  src={photoPreviewUrl}
                  alt="Captured product label preview"
                  className="h-16 w-16 shrink-0 rounded-lg border border-indigo-200 bg-white object-cover"
                />
              )}
            </div>

            {/* Hidden Native File Inputs (Camera Capture + Desktop Upload) */}
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={(e) => void handleImageFileSelected(e)}
              aria-label="Snap product label photo with camera"
              className="hidden"
            />
            <input
              ref={uploadInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleImageFileSelected(e)}
              aria-label="Upload product label photo from device"
              className="hidden"
            />

            <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                disabled={isExtracting || !isOnline}
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Camera aria-hidden="true" className="h-4 w-4" />
                <span>Snap Product Label (Camera)</span>
              </button>

              <button
                type="button"
                disabled={isExtracting || !isOnline}
                onClick={() => uploadInputRef.current?.click()}
                className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-indigo-300 bg-white px-4 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Upload aria-hidden="true" className="h-4 w-4" />
                <span>Upload Label Photo</span>
              </button>
            </div>

            {!isOnline && (
              <div
                data-testid="unknown-product-offline-notice"
                className="mt-3 flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
              >
                <WifiOff aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>Offline — enter product name &amp; price manually</span>
              </div>
            )}

            {/* AI Extraction Loading State */}
            {isExtracting && (
              <div
                data-testid="ai-extracting-banner"
                className="mt-3 flex items-center gap-2.5 rounded-lg border border-indigo-200 bg-white px-3.5 py-2.5 text-xs font-medium text-indigo-800"
              >
                <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin text-indigo-600" />
                <span>Reading product name &amp; MRP with Gemini Vision...</span>
              </div>
            )}

            {/* AI Confidence Badge & Notes */}
            {!isExtracting && aiResult && confidenceBadge && (
              <div
                data-testid="ai-extraction-result"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-xs"
              >
                <span
                  className={`inline-flex items-center rounded border px-2 py-0.5 font-semibold ${confidenceBadge.classes}`}
                >
                  {confidenceBadge.label}
                </span>
                <span className="text-slate-700">{aiResult.notes}</span>
              </div>
            )}

            {/* Non-blocking Warning Banner on AI failure or missing MRP */}
            {!isExtracting && aiWarning && (
              <div
                data-testid="ai-warning-banner"
                className="mt-3 flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
              >
                <AlertTriangle
                  aria-hidden="true"
                  className="mt-0.5 h-4 w-4 shrink-0 text-amber-600"
                />
                <span>{aiWarning}</span>
              </div>
            )}
          </div>

          {/* Editable Quick-Confirm Form */}
          <form
            id="unknown-product-form"
            onSubmit={handleSubmit}
            className="mt-4 space-y-3"
            noValidate
          >
            {/* Product Name */}
            <div>
              <label
                htmlFor="unknown-name"
                className="block text-sm font-medium text-slate-700"
              >
                Product Name <span className="text-rose-600">*</span>
              </label>
              <input
                id="unknown-name"
                type="text"
                value={form.name}
                onChange={(e) => {
                  userTouchedFormRef.current = true;
                  setForm((prev) => ({ ...prev, name: e.target.value }));
                  setErrors((prev) => ({ ...prev, name: undefined }));
                }}
                placeholder="e.g. Haldiram's Aloo Bhujia"
                className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              />
              {errors.name && (
                <p className="mt-1 text-xs font-medium text-rose-600">{errors.name}</p>
              )}
            </div>

            {/* Brand & Pack Size */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="unknown-brand"
                  className="block text-sm font-medium text-slate-700"
                >
                  Brand
                </label>
                <input
                  id="unknown-brand"
                  type="text"
                  value={form.brand}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    setForm((prev) => ({ ...prev, brand: e.target.value }));
                  }}
                  placeholder="e.g. Haldiram's"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
              </div>

              <div>
                <label
                  htmlFor="unknown-packsize"
                  className="block text-sm font-medium text-slate-700"
                >
                  Pack Size
                </label>
                <input
                  id="unknown-packsize"
                  type="text"
                  value={form.packSize}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    setForm((prev) => ({ ...prev, packSize: e.target.value }));
                  }}
                  placeholder="e.g. 200g, 500ml, 1kg"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
              </div>
            </div>

            {/* Category & Initial Stock */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="unknown-category"
                  className="block text-sm font-medium text-slate-700"
                >
                  Category
                </label>
                <select
                  id="unknown-category"
                  value={form.category}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    setForm((prev) => ({
                      ...prev,
                      category: e.target.value as ProductCategory,
                    }));
                  }}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                >
                  {PRODUCT_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="unknown-stock"
                  className="block text-sm font-medium text-slate-700"
                >
                  Initial Stock Qty
                </label>
                <input
                  id="unknown-stock"
                  type="number"
                  step="1"
                  min="0"
                  value={form.stockQty}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    setForm((prev) => ({ ...prev, stockQty: e.target.value }));
                    setErrors((prev) => ({ ...prev, stockQty: undefined }));
                  }}
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 font-mono text-sm text-slate-900 tabular-nums focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
                />
                {errors.stockQty && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.stockQty}</p>
                )}
              </div>
            </div>

            {/* MRP & Selling Price */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="unknown-mrp"
                  className="block text-sm font-medium text-slate-700"
                >
                  MRP (₹)
                </label>
                <input
                  id="unknown-mrp"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.mrp}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    const nextMrp = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      mrp: nextMrp,
                      price: prev.price === '' ? nextMrp : prev.price,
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
                  htmlFor="unknown-price"
                  className="block text-sm font-medium text-slate-700"
                >
                  Selling Price (₹) <span className="text-rose-600">*</span>
                </label>
                <input
                  ref={sellingPriceInputRef}
                  id="unknown-price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={form.price}
                  onChange={(e) => {
                    userTouchedFormRef.current = true;
                    setPriceHighlighted(false);
                    setForm((prev) => ({ ...prev, price: e.target.value }));
                    setErrors((prev) => ({ ...prev, price: undefined }));
                  }}
                  placeholder="0.00"
                  className={`mt-1.5 h-11 w-full rounded-lg border px-3.5 font-mono text-sm font-semibold text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500/20 ${
                    priceHighlighted
                      ? 'border-emerald-500 bg-emerald-50/70 ring-2 ring-emerald-500/20'
                      : 'border-slate-300 bg-white'
                  }`}
                />
                {errors.price && (
                  <p className="mt-1 text-xs font-medium text-rose-600">{errors.price}</p>
                )}
              </div>
            </div>

            {priceExceedsMrp && (
              <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  Selling price exceeds printed MRP. Verify before saving.
                </span>
              </div>
            )}

            {/* GST Slab Selector */}
            <div>
              <span className="block text-sm font-medium text-slate-700">GST Slab</span>
              <div className="mt-1.5 grid grid-cols-4 gap-2" role="group" aria-label="GST Slab">
                {GST_SLABS.map((slab) => {
                  const selected = form.gstRate === slab;
                  return (
                    <button
                      key={slab}
                      type="button"
                      onClick={() => {
                        userTouchedFormRef.current = true;
                        setForm((prev) => ({ ...prev, gstRate: slab }));
                      }}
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
          </form>
        </div>

        {/* Sticky Modal Footer */}
        <div className="flex flex-col-reverse gap-2.5 border-t border-slate-200 bg-slate-50 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-end sm:px-6">
          <button
            type="button"
            onClick={onClose}
            disabled={isExtracting}
            className="inline-flex h-11 items-center justify-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="unknown-product-form"
            disabled={isExtracting}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <PackagePlus aria-hidden="true" className="h-4 w-4" />
            <span>Save to Inventory &amp; Add to Cart</span>
          </button>
        </div>
      </div>
    </div>
  );
}
