import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileScan,
  IndianRupee,
  Minus,
  Package,
  PackageX,
  Pencil,
  Plus,
  Printer,
  ScanBarcode,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { PRODUCT_CATEGORIES, type Product } from '../types/pos';
import {
  computeInventoryMetrics,
  formatINR,
  getStockStatus,
  type StockStatus,
} from '../services/barcodeUtils';
import { exportInventoryToCsv } from '../services/csvInventoryService';
import { ProductFormModal } from '../components/ProductFormModal';
import { TestBarcodesModal } from '../components/TestBarcodesModal';
import { CsvImportModal } from '../components/CsvImportModal';
import { StockInwardModal } from '../components/StockInwardModal';
import { SupplierBillImportModal } from '../components/SupplierBillImportModal';
import { ConfirmModal } from '../components/ConfirmModal';
import { useOwnerAuth } from '../components/OwnerAuthContext';
import { useToast } from '../components/ToastProvider';

interface InventoryPageProps {
  products: readonly Product[];
  shopName: string;
  getProductByBarcode: (barcode: string) => Product | undefined;
  onSaveProduct: (product: Product) => void;
  onBatchSaveProducts: (products: readonly Product[]) => void;
  onDeleteProduct: (barcode: string) => void;
  onAdjustStock: (barcode: string, delta: number) => void;
}

type StockFilter = 'all' | StockStatus;

const STOCK_FILTER_OPTIONS: ReadonlyArray<{ id: StockFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'in_stock', label: 'In Stock' },
  { id: 'low_stock', label: 'Low Stock' },
  { id: 'out_of_stock', label: 'Out of Stock' },
];

function StockBadge({ product }: { product: Product }) {
  const status = getStockStatus(product);
  if (status === 'out_of_stock') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-rose-50 px-2 py-1 text-xs font-semibold text-rose-700">
        <span className="font-mono tabular-nums">{product.stockQty}</span>
        <span>Out of Stock</span>
      </span>
    );
  }
  if (status === 'low_stock') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-700">
        <span className="font-mono tabular-nums">{product.stockQty}</span>
        <span>Low Stock</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 px-2 py-1 text-xs font-semibold text-emerald-700">
      <span className="font-mono tabular-nums">{product.stockQty}</span>
      <span>In Stock</span>
    </span>
  );
}

export function InventoryPage({
  products,
  shopName,
  getProductByBarcode,
  onSaveProduct,
  onBatchSaveProducts,
  onDeleteProduct,
  onAdjustStock,
}: InventoryPageProps) {
  const { showToast } = useToast();
  const { requireOwnerAccess } = useOwnerAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [stockFilter, setStockFilter] = useState<StockFilter>('all');

  const [formModalOpen, setFormModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [barcodesModalOpen, setBarcodesModalOpen] = useState(false);
  const [csvImportOpen, setCsvImportOpen] = useState(false);
  const [stockInwardOpen, setStockInwardOpen] = useState(false);
  const [supplierBillOpen, setSupplierBillOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);

  const metrics = useMemo(() => computeInventoryMetrics(products), [products]);

  const availableCategories = useMemo(() => {
    const set = new Set<string>(PRODUCT_CATEGORIES);
    for (const item of products) {
      if (item.category) set.add(item.category);
    }
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((product) => {
      if (categoryFilter !== 'all' && product.category !== categoryFilter) {
        return false;
      }
      if (stockFilter !== 'all' && getStockStatus(product) !== stockFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      return (
        product.barcode.toLowerCase().includes(q) ||
        product.name.toLowerCase().includes(q) ||
        product.brand.toLowerCase().includes(q) ||
        product.category.toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, categoryFilter, stockFilter]);

  const existingBarcodes = useMemo(() => products.map((p) => p.barcode), [products]);

  const handleOpenAdd = () => {
    requireOwnerAccess(
      () => {
        setEditingProduct(null);
        setFormModalOpen(true);
      },
      'inventory',
      'Enter Owner PIN to add a product manually.'
    );
  };

  const handleOpenEdit = (product: Product) => {
    requireOwnerAccess(
      () => {
        setEditingProduct(product);
        setFormModalOpen(true);
      },
      'inventory',
      `Enter Owner PIN to edit "${product.name}".`
    );
  };

  const handleRequestDelete = (product: Product) => {
    requireOwnerAccess(
      () => setDeleteTarget(product),
      'inventory',
      `Enter Owner PIN to delete "${product.name}".`
    );
  };

  const handleProtectedAdjustStock = (product: Product, delta: number) => {
    requireOwnerAccess(
      () => onAdjustStock(product.barcode, delta),
      'inventory',
      `Enter Owner PIN to adjust stock for "${product.name}".`
    );
  };

  const handleSave = (saved: Product) => {
    const isEdit = editingProduct !== null;
    onSaveProduct(saved);
    setFormModalOpen(false);
    setEditingProduct(null);
    showToast(
      'success',
      isEdit ? 'Product updated' : 'Product added to inventory',
      `${saved.name} (${saved.barcode})`
    );
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget) return;
    const removed = deleteTarget;
    onDeleteProduct(removed.barcode);
    setDeleteTarget(null);
    showToast('info', 'Product deleted', `${removed.name} removed from inventory.`);
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setCategoryFilter('all');
    setStockFilter('all');
  };

  const handleExportCsv = () => {
    try {
      exportInventoryToCsv(products);
      showToast(
        'success',
        'Inventory CSV exported',
        `Exported ${products.length} products to CSV.`
      );
    } catch {
      showToast('error', 'Export failed', 'Could not export inventory CSV.');
    }
  };

  return (
    <div className="mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8 print:p-0">
      {/* Main Inventory UI (hidden when printing barcodes) */}
      <div className="print:hidden">
        {/* Page Header */}
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Inventory Catalog
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Manage barcodes, Indian retail pricing, GST slabs, stock-inward GRN, and bulk imports.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setStockInwardOpen(true)}
              data-testid="open-stock-inward-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 whitespace-nowrap"
            >
              <ScanBarcode aria-hidden="true" className="h-4 w-4" />
              <span>Stock Inward (GRN)</span>
            </button>
            <button
              type="button"
              onClick={() => setSupplierBillOpen(true)}
              data-testid="open-supplier-bill-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3.5 text-sm font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 whitespace-nowrap"
            >
              <FileScan aria-hidden="true" className="h-4 w-4" />
              <span>AI Scan Purchase Bill</span>
            </button>
            <button
              type="button"
              onClick={() => setCsvImportOpen(true)}
              data-testid="open-csv-import-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Upload aria-hidden="true" className="h-4 w-4 text-slate-500" />
              <span>Bulk CSV Import</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              data-testid="export-csv-btn"
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Download aria-hidden="true" className="h-4 w-4 text-slate-500" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setBarcodesModalOpen(true)}
              className="inline-flex h-11 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer aria-hidden="true" className="h-4 w-4 text-slate-500" />
              <span>Print Test Barcodes</span>
            </button>
            <button
              type="button"
              onClick={handleOpenAdd}
              className="inline-flex h-11 items-center gap-2 rounded-lg bg-emerald-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-emerald-700 whitespace-nowrap"
            >
              <Plus aria-hidden="true" className="h-4 w-4" />
              <span>Add Product</span>
            </button>
          </div>
        </div>

        {/* 4 Top KPI Summary Cards */}
        <section
          aria-label="Inventory summary"
          className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
        >
          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Total SKUs</span>
              <Package aria-hidden="true" className="h-4 w-4 text-indigo-600" />
            </div>
            <p
              data-testid="kpi-total-skus"
              className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums"
            >
              {metrics.totalSkus}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Low Stock Alerts</span>
              <AlertTriangle aria-hidden="true" className="h-4 w-4 text-amber-600" />
            </div>
            <p
              data-testid="kpi-low-stock"
              className="mt-2 font-mono text-2xl font-bold text-amber-600 tabular-nums"
            >
              {metrics.lowStockCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Out of Stock</span>
              <PackageX aria-hidden="true" className="h-4 w-4 text-rose-600" />
            </div>
            <p
              data-testid="kpi-out-of-stock"
              className="mt-2 font-mono text-2xl font-bold text-rose-600 tabular-nums"
            >
              {metrics.outOfStockCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Total Stock Value</span>
              <IndianRupee aria-hidden="true" className="h-4 w-4 text-emerald-600" />
            </div>
            <p
              data-testid="kpi-stock-value"
              className="mt-2 truncate font-mono text-xl font-bold text-slate-900 tabular-nums sm:text-2xl"
            >
              {formatINR(metrics.totalStockValue)}
            </p>
          </div>
        </section>

        {/* Filter & Search Toolbar */}
        <section
          aria-label="Inventory filters"
          className="mt-6 rounded-xl border border-slate-200 bg-white p-4"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            {/* Search Input */}
            <div className="relative flex-1">
              <label htmlFor="inventory-search" className="sr-only">
                Search products by barcode, name, or brand
              </label>
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400"
              />
              <input
                id="inventory-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by barcode, product name, or brand..."
                className="h-11 w-full rounded-lg border border-slate-200 bg-slate-50 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition-colors focus:border-indigo-500 focus:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              />
            </div>

            {/* Category Dropdown */}
            <div className="sm:w-52">
              <label htmlFor="inventory-category-filter" className="sr-only">
                Filter by category
              </label>
              <select
                id="inventory-category-filter"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="h-11 w-full rounded-lg border border-slate-200 bg-white px-3.5 text-sm text-slate-800 focus:border-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/20"
              >
                <option value="all">All Categories</option>
                {availableCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Segmented Stock Filter Buttons */}
            <div
              role="group"
              aria-label="Filter by stock status"
              className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1"
            >
              {STOCK_FILTER_OPTIONS.map((option) => {
                const active = stockFilter === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => setStockFilter(option.id)}
                    aria-pressed={active}
                    className={`h-9 rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
            <span className="font-mono tabular-nums">
              Showing {filteredProducts.length} of {products.length} products
            </span>
            {(searchQuery || categoryFilter !== 'all' || stockFilter !== 'all') && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="font-medium text-indigo-600 hover:text-indigo-700"
              >
                Reset filters
              </button>
            )}
          </div>
        </section>

        {/* Product List: Empty State, Desktop Table, or Mobile Cards */}
        {filteredProducts.length === 0 ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-10 text-center">
            <Package aria-hidden="true" className="mx-auto h-10 w-10 text-slate-300" />
            <h2 className="mt-3 text-base font-semibold text-slate-900">
              No matching products found
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Try adjusting your search query or filters, or add a new SKU to the catalog.
            </p>
            <div className="mt-5 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={handleResetFilters}
                className="inline-flex h-11 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Reset filters
              </button>
              <button
                type="button"
                onClick={handleOpenAdd}
                className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-indigo-600 px-4 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <Plus aria-hidden="true" className="h-4 w-4" />
                <span>Add Product</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Data Table */}
            <div className="mt-4 hidden overflow-hidden rounded-xl border border-slate-200 bg-white md:block">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                      <th className="px-4 py-3">Barcode</th>
                      <th className="px-4 py-3">Product</th>
                      <th className="px-4 py-3">Category</th>
                      <th className="px-4 py-3 text-right">MRP / Price</th>
                      <th className="px-4 py-3 text-right">GST</th>
                      <th className="px-4 py-3">Stock</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredProducts.map((product) => {
                      const hasDiscount = product.price < product.mrp;
                      return (
                        <tr
                          key={product.barcode}
                          className="transition-colors hover:bg-slate-50/70"
                        >
                          <td className="px-4 py-3.5 font-mono text-xs font-medium text-slate-600 tabular-nums whitespace-nowrap">
                            {product.barcode}
                          </td>
                          <td className="px-4 py-3.5">
                            <p className="font-semibold text-slate-900">{product.name}</p>
                            <p className="mt-0.5 text-xs text-slate-500">
                              {[product.brand, product.packSize].filter(Boolean).join(' · ') || 'Standard'}
                            </p>
                          </td>
                          <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                            {product.category}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums whitespace-nowrap">
                            <span className="font-semibold text-slate-900">
                              {formatINR(product.price)}
                            </span>
                            {hasDiscount && (
                              <span className="ml-2 text-xs text-slate-400 line-through">
                                {formatINR(product.mrp)}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                            {product.gstRate}%
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <StockBadge product={product} />
                          </td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleProtectedAdjustStock(product, -1)}
                                disabled={product.stockQty <= 0}
                                aria-label={`Decrease stock for ${product.name}`}
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleProtectedAdjustStock(product, 1)}
                                aria-label={`Increase stock for ${product.name}`}
                                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-100"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleOpenEdit(product)}
                                aria-label={`Edit ${product.name}`}
                                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-indigo-50 hover:text-indigo-600"
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRequestDelete(product)}
                                aria-label={`Delete ${product.name}`}
                                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600"
                              >
                                <Trash2 className="h-4 w-4" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Mobile Card List */}
            <div className="mt-4 space-y-3 md:hidden">
              {filteredProducts.map((product) => {
                const hasDiscount = product.price < product.mrp;
                return (
                  <article
                    key={product.barcode}
                    className="rounded-xl border border-slate-200 bg-white p-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-slate-900">{product.name}</h3>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {[product.brand, product.packSize, product.category]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </div>
                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <p className="text-sm font-bold text-slate-900">
                          {formatINR(product.price)}
                        </p>
                        {hasDiscount && (
                          <p className="text-[11px] text-slate-400 line-through">
                            {formatINR(product.mrp)}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs">
                      <span className="font-mono text-slate-500 tabular-nums">
                        {product.barcode} · GST {product.gstRate}%
                      </span>
                      <StockBadge product={product} />
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleProtectedAdjustStock(product, -1)}
                          disabled={product.stockQty <= 0}
                          aria-label={`Decrease stock for ${product.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <Minus className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleProtectedAdjustStock(product, 1)}
                          aria-label={`Increase stock for ${product.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                        >
                          <Plus className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOpenEdit(product)}
                          aria-label={`Edit ${product.name}`}
                          className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRequestDelete(product)}
                          aria-label={`Delete ${product.name}`}
                          className="flex h-11 w-11 items-center justify-center rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Modals */}
      <ProductFormModal
        open={formModalOpen}
        editingProduct={editingProduct}
        existingBarcodes={existingBarcodes}
        onSave={handleSave}
        onClose={() => {
          setFormModalOpen(false);
          setEditingProduct(null);
        }}
      />

      <TestBarcodesModal
        open={barcodesModalOpen}
        products={products}
        shopName={shopName}
        onClose={() => setBarcodesModalOpen(false)}
      />

      <CsvImportModal
        open={csvImportOpen}
        existingProducts={products}
        onBatchSaveProducts={onBatchSaveProducts}
        onClose={() => setCsvImportOpen(false)}
      />

      <StockInwardModal
        open={stockInwardOpen}
        getProductByBarcode={getProductByBarcode}
        onSaveProduct={onSaveProduct}
        onOpenSupplierBillModal={() => setSupplierBillOpen(true)}
        onClose={() => setStockInwardOpen(false)}
      />

      <SupplierBillImportModal
        open={supplierBillOpen}
        existingProducts={products}
        onBatchSaveProducts={onBatchSaveProducts}
        onClose={() => setSupplierBillOpen(false)}
      />

      <ConfirmModal
        open={deleteTarget !== null}
        title="Delete Product"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" (${deleteTarget.barcode}) from your inventory? This cannot be undone unless restored from a JSON backup.`
            : ''
        }
        confirmLabel="Delete Product"
        variant="danger"
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
