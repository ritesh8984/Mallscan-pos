import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AppBackupPayload,
  AppRoute,
  BillDiscount,
  CartItem,
  Customer,
  HeldBill,
  Invoice,
  KhataTransaction,
  PaidNowMethod,
  PaymentMethod,
  Product,
  ShopSettings,
} from './types/pos';
import { storageRepo } from './services/storageRepo';
import { SYNC_UPDATED_EVENT } from './services/cloudSyncService';
import { computeInventoryMetrics } from './services/barcodeUtils';
import {
  finalizeCheckout,
  type FinalizeCheckoutCustomer,
  type FinalizeCheckoutResult,
} from './services/invoiceService';
import {
  addCreditToKhata,
  recordKhataPayment,
  type KhataMutationResult,
} from './services/khataService';
import { ToastProvider } from './components/ToastProvider';
import { CloudSyncProvider } from './components/CloudSyncContext';
import { OwnerAuthProvider } from './components/OwnerAuthContext';
import { NavShell } from './components/NavShell';
import { DocsExplorer } from './components/DocsExplorer';
import { POSCounterPage } from './pages/POSCounterPage';
import { InventoryPage } from './pages/InventoryPage';
import { BillsHistoryPage } from './pages/BillsHistoryPage';
import { KhataPage } from './pages/KhataPage';
import { SettingsPage } from './pages/SettingsPage';

function MallScanAppShell() {
  const [activeRoute, setActiveRoute] = useState<AppRoute>('pos');
  const [focusCloudSyncNonce, setFocusCloudSyncNonce] = useState(0);
  const [products, setProducts] = useState<Product[]>(() => storageRepo.listProducts());
  const [settings, setSettings] = useState<ShopSettings>(() => storageRepo.getSettings());
  const [invoices, setInvoices] = useState<Invoice[]>(() => storageRepo.listInvoices());
  const [heldBills, setHeldBills] = useState<HeldBill[]>(() => storageRepo.getHeldBills());
  const [customers, setCustomers] = useState<Customer[]>(() => storageRepo.listCustomers());
  const [khataTransactions, setKhataTransactions] = useState<KhataTransaction[]>(() =>
    storageRepo.getKhataTransactions()
  );

  // Live refresh across open views whenever remote Firestore snapshots or cloud pull update local cache
  useEffect(() => {
    const handleSyncUpdated = () => {
      setProducts(storageRepo.listProducts());
      setSettings(storageRepo.getSettings());
      setInvoices(storageRepo.listInvoices());
      setHeldBills(storageRepo.getHeldBills());
      setCustomers(storageRepo.listCustomers());
      setKhataTransactions(storageRepo.getKhataTransactions());
    };
    window.addEventListener(SYNC_UPDATED_EVENT, handleSyncUpdated);
    return () => {
      window.removeEventListener(SYNC_UPDATED_EVENT, handleSyncUpdated);
    };
  }, []);

  const handleOpenCloudSync = useCallback(() => {
    setActiveRoute('settings');
    setFocusCloudSyncNonce((n) => n + 1);
  }, []);

  const metrics = useMemo(() => computeInventoryMetrics(products), [products]);
  const lowStockAlertCount = metrics.lowStockCount + metrics.outOfStockCount;
  const khataDueCustomersCount = useMemo(
    () => customers.filter((c) => (c.creditBalance ?? 0) > 0).length,
    [customers]
  );

  const handleGetProductByBarcode = useCallback((barcode: string) => {
    return storageRepo.getProductByBarcode(barcode);
  }, []);

  const handleGetCustomer = useCallback((mobile: string) => {
    return storageRepo.getCustomer(mobile);
  }, []);

  const handleSaveCustomer = useCallback((customer: Customer) => {
    const saved = storageRepo.saveCustomer(customer);
    setCustomers(storageRepo.listCustomers());
    return saved;
  }, []);

  const handleSaveProduct = useCallback((product: Product) => {
    storageRepo.saveProduct(product);
    setProducts(storageRepo.listProducts());
  }, []);

  const handleBatchSaveProducts = useCallback((batch: readonly Product[]) => {
    for (const product of batch) {
      storageRepo.saveProduct(product);
    }
    setProducts(storageRepo.listProducts());
  }, []);

  const handleDeleteProduct = useCallback((barcode: string) => {
    storageRepo.deleteProduct(barcode);
    setProducts(storageRepo.listProducts());
  }, []);

  const handleAdjustStock = useCallback((barcode: string, delta: number) => {
    storageRepo.adjustStock(barcode, delta);
    setProducts(storageRepo.listProducts());
  }, []);

  const handleSaveSettings = useCallback((next: ShopSettings) => {
    const saved = storageRepo.saveSettings(next);
    setSettings(saved);
  }, []);

  const handleSaveHeldBill = useCallback((bill: HeldBill) => {
    storageRepo.saveHeldBill(bill);
    setHeldBills(storageRepo.getHeldBills());
  }, []);

  const handleDeleteHeldBill = useCallback((id: string) => {
    storageRepo.deleteHeldBill(id);
    setHeldBills(storageRepo.getHeldBills());
  }, []);

  const handleFinalizeCheckout = useCallback(
    (payload: {
      customer: FinalizeCheckoutCustomer;
      items: readonly CartItem[];
      billDiscount: BillDiscount;
      paymentMethod: PaymentMethod;
      amountPaid?: number;
      paidNowMethod?: PaidNowMethod;
      khataNote?: string;
    }): FinalizeCheckoutResult => {
      const result = finalizeCheckout({
        customer: payload.customer,
        items: payload.items,
        billDiscount: payload.billDiscount,
        paymentMethod: payload.paymentMethod,
        amountPaid: payload.amountPaid,
        paidNowMethod: payload.paidNowMethod,
        khataNote: payload.khataNote,
        settings,
        repo: storageRepo,
      });
      setProducts(storageRepo.listProducts());
      setSettings(result.updatedSettings);
      setInvoices(storageRepo.listInvoices());
      setCustomers(storageRepo.listCustomers());
      setKhataTransactions(storageRepo.getKhataTransactions());
      return result;
    },
    [settings]
  );

  const handleRecordKhataPayment = useCallback(
    (payload: {
      customerMobile: string;
      amount: number;
      paymentMethod: PaidNowMethod;
      note?: string;
    }): KhataMutationResult => {
      const result = recordKhataPayment({
        customerMobile: payload.customerMobile,
        amount: payload.amount,
        paymentMethod: payload.paymentMethod,
        note: payload.note,
        repo: storageRepo,
      });
      setCustomers(storageRepo.listCustomers());
      setKhataTransactions(storageRepo.getKhataTransactions());
      return result;
    },
    []
  );

  const handleAddManualKhataCredit = useCallback(
    (payload: {
      customerMobile: string;
      customerName?: string;
      amount: number;
      note?: string;
    }): KhataMutationResult => {
      const result = addCreditToKhata({
        customerMobile: payload.customerMobile,
        customerName: payload.customerName,
        amount: payload.amount,
        type: 'manual_credit',
        note: payload.note,
        repo: storageRepo,
      });
      setCustomers(storageRepo.listCustomers());
      setKhataTransactions(storageRepo.getKhataTransactions());
      return result;
    },
    []
  );

  const handleInvoiceUpdated = useCallback((updated: Invoice) => {
    setInvoices((prev) => {
      const exists = prev.some((inv) => inv.invoiceId === updated.invoiceId);
      if (exists) {
        return prev.map((inv) =>
          inv.invoiceId === updated.invoiceId ? updated : inv
        );
      }
      return [updated, ...prev];
    });
  }, []);

  const handleReturnCompleted = useCallback((updated: Invoice) => {
    setInvoices((prev) =>
      prev.map((inv) => (inv.invoiceId === updated.invoiceId ? updated : inv))
    );
    setProducts(storageRepo.listProducts());
    setCustomers(storageRepo.listCustomers());
    setKhataTransactions(storageRepo.getKhataTransactions());
  }, []);

  const handleExportBackup = useCallback((): AppBackupPayload => {
    return storageRepo.exportBackup();
  }, []);

  const handleImportBackup = useCallback((payload: AppBackupPayload) => {
    const summary = storageRepo.importBackup(payload);
    setProducts(storageRepo.listProducts());
    setSettings(storageRepo.getSettings());
    setInvoices(storageRepo.listInvoices());
    setHeldBills(storageRepo.getHeldBills());
    setCustomers(storageRepo.listCustomers());
    setKhataTransactions(storageRepo.getKhataTransactions());
    return summary;
  }, []);

  const handleResetSeedProducts = useCallback(() => {
    const seeded = storageRepo.resetToSeedProducts();
    setProducts(seeded);
  }, []);

  return (
    <OwnerAuthProvider settings={settings}>
      <NavShell
        activeRoute={activeRoute}
        onNavigate={setActiveRoute}
        onOpenCloudSync={handleOpenCloudSync}
        settings={settings}
        lowStockAlertCount={lowStockAlertCount}
        khataDueCustomersCount={khataDueCustomersCount}
      >
        {activeRoute === 'pos' && (
          <POSCounterPage
            products={products}
            settings={settings}
            heldBills={heldBills}
            getProductByBarcode={handleGetProductByBarcode}
            getCustomer={handleGetCustomer}
            saveCustomer={handleSaveCustomer}
            onSaveProduct={handleSaveProduct}
            onSaveHeldBill={handleSaveHeldBill}
            onDeleteHeldBill={handleDeleteHeldBill}
            onFinalizeCheckout={handleFinalizeCheckout}
            onInvoiceUpdated={handleInvoiceUpdated}
          />
        )}

        {activeRoute === 'inventory' && (
          <InventoryPage
            products={products}
            shopName={settings.shopName}
            getProductByBarcode={handleGetProductByBarcode}
            onSaveProduct={handleSaveProduct}
            onBatchSaveProducts={handleBatchSaveProducts}
            onDeleteProduct={handleDeleteProduct}
            onAdjustStock={handleAdjustStock}
          />
        )}

        {activeRoute === 'khata' && (
          <KhataPage
            customers={customers}
            khataTransactions={khataTransactions}
            settings={settings}
            onRecordPayment={handleRecordKhataPayment}
            onAddManualCredit={handleAddManualKhataCredit}
          />
        )}

        {activeRoute === 'settings' && (
          <SettingsPage
            settings={settings}
            productsCount={products.length}
            focusCloudSyncNonce={focusCloudSyncNonce}
            onSaveSettings={handleSaveSettings}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
            onResetSeedProducts={handleResetSeedProducts}
          />
        )}

        {activeRoute === 'history' && (
          <BillsHistoryPage
            invoices={invoices}
            settings={settings}
            onInvoiceUpdated={handleInvoiceUpdated}
            onReturnCompleted={handleReturnCompleted}
            onNavigate={setActiveRoute}
          />
        )}

        {activeRoute === 'docs' && <DocsExplorer embedded />}
      </NavShell>
    </OwnerAuthProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <CloudSyncProvider>
        <MallScanAppShell />
      </CloudSyncProvider>
    </ToastProvider>
  );
}
