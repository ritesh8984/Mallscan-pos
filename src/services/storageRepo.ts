import type {
  AppBackupPayload,
  Customer,
  DeliveryMode,
  DeliveryStatus,
  GstSlab,
  HeldBill,
  Invoice,
  KhataEntryType,
  KhataTransaction,
  Product,
  ShopSettings,
} from '../types/pos';
import { createSeedProducts } from '../data/seedProducts';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const STORAGE_KEYS = {
  PRODUCTS: 'mallscan_pos_v1_products',
  CUSTOMERS: 'mallscan_pos_v1_customers',
  INVOICES: 'mallscan_pos_v1_invoices',
  SETTINGS: 'mallscan_pos_v1_settings',
  HELD_BILLS: 'mallscan_pos_v1_held_bills',
  KHATA: 'mallscan_pos_v1_khata',
} as const;

export const BACKUP_SCHEMA_VERSION = 1;

export function createDefaultShopSettings(): ShopSettings {
  return {
    shopName: 'SmartMart Superstore',
    address: '14, MG Road, Indiranagar, Bengaluru 560038',
    phone: '9876543210',
    gstin: '',
    enableGst: true,
    upiId: 'smartmart@upi',
    invoicePrefix: 'INV-2026-',
    nextInvoiceNumber: 1,
    deliveryMode: 'whatsapp_instant',
    autoSendOnCheckout: true,
    webhookUrl: '',
    webhookApiKey: '',
    ownerPinEnabled: false,
    ownerPinHash: '',
    pinProtectSettings: true,
    pinProtectInventoryEdit: true,
    pinProtectRefunds: true,
    pinProtectRevenue: false,
  };
}

export interface IStorageRepository {
  // Products
  listProducts(): Product[];
  getProductByBarcode(barcode: string): Product | undefined;
  saveProduct(product: Product): Product;
  deleteProduct(barcode: string): void;
  adjustStock(barcode: string, delta: number): Product | undefined;
  resetToSeedProducts(): Product[];

  // Customers
  listCustomers(): Customer[];
  getCustomer(mobile: string): Customer | undefined;
  saveCustomer(customer: Customer): Customer;

  // Invoices
  listInvoices(): Invoice[];
  getInvoice(invoiceId: string): Invoice | undefined;
  saveInvoice(invoice: Invoice): Invoice;
  updateInvoice(invoice: Invoice): Invoice;
  updateInvoiceDeliveryStatus(invoiceId: string, status: DeliveryStatus): Invoice | undefined;

  // Held / Parked Bills
  getHeldBills(): HeldBill[];
  saveHeldBill(bill: HeldBill): HeldBill;
  deleteHeldBill(id: string): void;

  // Khata / Udhaar Ledger
  getKhataTransactions(customerMobile?: string): KhataTransaction[];
  recordKhataTransaction(tx: KhataTransaction): KhataTransaction;

  // Settings
  getSettings(): ShopSettings;
  saveSettings(settings: ShopSettings): ShopSettings;

  // Backup & Restore
  exportBackup(): AppBackupPayload;
  importBackup(payload: AppBackupPayload): {
    productsCount: number;
    customersCount: number;
    invoicesCount: number;
  };
}

export type CloudMutationEvent =
  | { type: 'upsert_product'; product: Product }
  | { type: 'delete_product'; barcode: string }
  | { type: 'replace_products'; products: Product[] }
  | { type: 'upsert_customer'; customer: Customer }
  | { type: 'upsert_invoice'; invoice: Invoice }
  | { type: 'upsert_held_bill'; bill: HeldBill }
  | { type: 'delete_held_bill'; id: string }
  | { type: 'upsert_khata'; tx: KhataTransaction }
  | { type: 'upsert_settings'; settings: ShopSettings }
  | { type: 'import_backup'; payload: AppBackupPayload };

export type CloudMutationListener = (event: CloudMutationEvent) => void;

const VALID_GST_SLABS = new Set<number>([0, 5, 12, 18]);
const VALID_DELIVERY_MODES = new Set<string>(['whatsapp_instant', 'sms_instant', 'webhook_api']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeGstSlab(value: unknown): GstSlab {
  if (typeof value === 'number' && VALID_GST_SLABS.has(value)) {
    return value as GstSlab;
  }
  return 0;
}

function normalizeDeliveryMode(value: unknown): DeliveryMode {
  if (typeof value === 'string' && VALID_DELIVERY_MODES.has(value)) {
    return value as DeliveryMode;
  }
  return 'whatsapp_instant';
}

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/i;

function sanitizeSettings(raw: unknown): ShopSettings {
  const defaults = createDefaultShopSettings();
  if (!isRecord(raw)) {
    return defaults;
  }
  const rawPinHash =
    typeof raw.ownerPinHash === 'string' && SHA256_HEX_REGEX.test(raw.ownerPinHash.trim())
      ? raw.ownerPinHash.trim().toLowerCase()
      : '';
  const ownerPinEnabled = raw.ownerPinEnabled === true && rawPinHash.length === 64;

  return {
    shopName:
      typeof raw.shopName === 'string' && raw.shopName.trim().length > 0
        ? raw.shopName.trim()
        : defaults.shopName,
    address: typeof raw.address === 'string' ? raw.address : defaults.address,
    phone: typeof raw.phone === 'string' ? raw.phone : defaults.phone,
    gstin: typeof raw.gstin === 'string' ? raw.gstin : defaults.gstin,
    enableGst: typeof raw.enableGst === 'boolean' ? raw.enableGst : defaults.enableGst,
    upiId: typeof raw.upiId === 'string' ? raw.upiId : defaults.upiId,
    invoicePrefix:
      typeof raw.invoicePrefix === 'string' && raw.invoicePrefix.trim().length > 0
        ? raw.invoicePrefix.trim()
        : defaults.invoicePrefix,
    nextInvoiceNumber:
      typeof raw.nextInvoiceNumber === 'number' &&
      Number.isInteger(raw.nextInvoiceNumber) &&
      raw.nextInvoiceNumber >= 1
        ? raw.nextInvoiceNumber
        : defaults.nextInvoiceNumber,
    deliveryMode: normalizeDeliveryMode(raw.deliveryMode),
    autoSendOnCheckout:
      typeof raw.autoSendOnCheckout === 'boolean'
        ? raw.autoSendOnCheckout
        : defaults.autoSendOnCheckout,
    webhookUrl: typeof raw.webhookUrl === 'string' ? raw.webhookUrl : defaults.webhookUrl,
    webhookApiKey:
      typeof raw.webhookApiKey === 'string' ? raw.webhookApiKey : defaults.webhookApiKey,
    ownerPinEnabled,
    ownerPinHash: rawPinHash,
    pinProtectSettings:
      typeof raw.pinProtectSettings === 'boolean'
        ? raw.pinProtectSettings
        : defaults.pinProtectSettings,
    pinProtectInventoryEdit:
      typeof raw.pinProtectInventoryEdit === 'boolean'
        ? raw.pinProtectInventoryEdit
        : defaults.pinProtectInventoryEdit,
    pinProtectRefunds:
      typeof raw.pinProtectRefunds === 'boolean'
        ? raw.pinProtectRefunds
        : defaults.pinProtectRefunds,
    pinProtectRevenue:
      typeof raw.pinProtectRevenue === 'boolean'
        ? raw.pinProtectRevenue
        : defaults.pinProtectRevenue,
  };
}

const VALID_KHATA_ENTRY_TYPES = new Set<KhataEntryType>([
  'credit_sale',
  'payment_received',
  'return_adjustment',
  'manual_credit',
]);

function isValidKhataTransactionRecord(raw: unknown): raw is KhataTransaction {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.id === 'string' &&
    raw.id.trim().length > 0 &&
    typeof raw.customerMobile === 'string' &&
    raw.customerMobile.trim().length > 0 &&
    typeof raw.timestamp === 'string' &&
    typeof raw.type === 'string' &&
    VALID_KHATA_ENTRY_TYPES.has(raw.type as KhataEntryType) &&
    typeof raw.amount === 'number' &&
    Number.isFinite(raw.amount) &&
    raw.amount >= 0 &&
    typeof raw.balanceAfter === 'number' &&
    Number.isFinite(raw.balanceAfter)
  );
}

function isValidHeldBillRecord(raw: unknown): raw is HeldBill {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.id === 'string' &&
    raw.id.trim().length > 0 &&
    typeof raw.heldAt === 'string' &&
    isRecord(raw.customer) &&
    Array.isArray(raw.items) &&
    typeof raw.grandTotal === 'number' &&
    Number.isFinite(raw.grandTotal)
  );
}

function isValidProductRecord(raw: unknown): raw is Product {
  if (!isRecord(raw)) return false;
  return (
    typeof raw.barcode === 'string' &&
    raw.barcode.trim().length > 0 &&
    typeof raw.name === 'string' &&
    raw.name.trim().length > 0 &&
    typeof raw.mrp === 'number' &&
    Number.isFinite(raw.mrp) &&
    raw.mrp >= 0 &&
    typeof raw.price === 'number' &&
    Number.isFinite(raw.price) &&
    raw.price >= 0 &&
    typeof raw.stockQty === 'number' &&
    Number.isFinite(raw.stockQty) &&
    raw.stockQty >= 0
  );
}

function sanitizeProduct(raw: Product): Product {
  return {
    barcode: raw.barcode.trim(),
    name: raw.name.trim(),
    brand: typeof raw.brand === 'string' ? raw.brand.trim() : '',
    packSize: typeof raw.packSize === 'string' ? raw.packSize.trim() : '',
    category: typeof raw.category === 'string' && raw.category.trim() ? raw.category.trim() : 'Other',
    mrp: Math.max(0, Number(raw.mrp)),
    price: Math.max(0, Number(raw.price)),
    gstRate: normalizeGstSlab(raw.gstRate),
    stockQty: Math.max(0, Math.floor(Number(raw.stockQty))),
    lowStockThreshold:
      typeof raw.lowStockThreshold === 'number' && Number.isFinite(raw.lowStockThreshold) && raw.lowStockThreshold >= 0
        ? Math.floor(raw.lowStockThreshold)
        : 5,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString(),
  };
}

export function validateBackupPayload(raw: unknown): {
  valid: true;
  payload: AppBackupPayload;
} | {
  valid: false;
  error: string;
} {
  if (!isRecord(raw)) {
    return { valid: false, error: 'Backup file must contain a valid JSON object.' };
  }
  if (typeof raw.version !== 'number' || raw.version < 1) {
    return { valid: false, error: 'Missing or unsupported backup version number.' };
  }
  if (!isRecord(raw.settings)) {
    return { valid: false, error: 'Backup file is missing shop settings.' };
  }
  if (!Array.isArray(raw.products)) {
    return { valid: false, error: 'Backup file is missing the products list.' };
  }
  if (!Array.isArray(raw.customers) || !Array.isArray(raw.invoices)) {
    return { valid: false, error: 'Backup file is missing customers or invoices arrays.' };
  }

  const sanitizedProducts: Product[] = [];
  for (const item of raw.products) {
    if (!isValidProductRecord(item)) {
      return { valid: false, error: 'One or more products in the backup file have invalid fields.' };
    }
    sanitizedProducts.push(sanitizeProduct(item));
  }

  const sanitizedHeldBills = Array.isArray(raw.heldBills)
    ? raw.heldBills.filter(isValidHeldBillRecord)
    : undefined;

  const sanitizedKhataTransactions = Array.isArray(raw.khataTransactions)
    ? raw.khataTransactions.filter(isValidKhataTransactionRecord)
    : undefined;

  return {
    valid: true,
    payload: {
      version: raw.version,
      exportedAt: typeof raw.exportedAt === 'string' ? raw.exportedAt : new Date().toISOString(),
      settings: sanitizeSettings(raw.settings),
      products: sanitizedProducts,
      customers: raw.customers as Customer[],
      invoices: raw.invoices as Invoice[],
      ...(sanitizedHeldBills ? { heldBills: sanitizedHeldBills } : {}),
      ...(sanitizedKhataTransactions ? { khataTransactions: sanitizedKhataTransactions } : {}),
    },
  };
}

class MemoryFallbackStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

function getBrowserStorage(): StorageLike {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Fallback to in-memory storage if browser blocks localStorage
  }
  return new MemoryFallbackStorage();
}

export class LocalStorageRepository implements IStorageRepository {
  private readonly storage: StorageLike;
  private cloudMutationListener: CloudMutationListener | null = null;
  private isApplyingRemoteSync = false;

  constructor(storage?: StorageLike) {
    this.storage = storage ?? getBrowserStorage();
    this.ensureSeeded();
  }

  setCloudMutationListener(listener: CloudMutationListener | null): void {
    this.cloudMutationListener = listener;
  }

  private emitCloudMutation(event: CloudMutationEvent): void {
    if (this.isApplyingRemoteSync || !this.cloudMutationListener) {
      return;
    }
    try {
      this.cloudMutationListener(event);
    } catch {
      // Never block local counter operations if cloud mirror throws
    }
  }

  private runSilentRemoteUpdate(fn: () => void): void {
    this.isApplyingRemoteSync = true;
    try {
      fn();
    } finally {
      this.isApplyingRemoteSync = false;
    }
  }

  applyRemoteSettings(raw: unknown): ShopSettings {
    const clean = sanitizeSettings(raw);
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.SETTINGS, clean);
    });
    return clean;
  }

  applyRemoteProducts(rawProducts: readonly unknown[]): Product[] {
    const clean = rawProducts.filter(isValidProductRecord).map(sanitizeProduct);
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.PRODUCTS, clean);
    });
    return clean;
  }

  applyRemoteCustomers(rawCustomers: readonly unknown[]): Customer[] {
    const clean = rawCustomers.filter(
      (item): item is Customer =>
        isRecord(item) &&
        typeof item.mobile === 'string' &&
        item.mobile.trim().length > 0 &&
        typeof item.visitCount === 'number' &&
        typeof item.totalSpent === 'number'
    );
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.CUSTOMERS, clean);
    });
    return clean;
  }

  applyRemoteHeldBills(rawBills: readonly unknown[]): HeldBill[] {
    const clean = rawBills
      .filter(isValidHeldBillRecord)
      .sort((a, b) => Date.parse(b.heldAt) - Date.parse(a.heldAt));
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.HELD_BILLS, clean);
    });
    return clean;
  }

  mergeRemoteInvoices(remoteInvoices: readonly unknown[], replaceAll = false): Invoice[] {
    const validRemote = remoteInvoices.filter(
      (item): item is Invoice =>
        isRecord(item) &&
        typeof item.invoiceId === 'string' &&
        item.invoiceId.trim().length > 0 &&
        typeof item.timestamp === 'string' &&
        Array.isArray(item.items)
    );
    const mergedMap = new Map<string, Invoice>();
    if (!replaceAll) {
      for (const local of this.listInvoices()) {
        mergedMap.set(local.invoiceId, local);
      }
    }
    for (const remote of validRemote) {
      mergedMap.set(remote.invoiceId, remote);
    }
    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
    );
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.INVOICES, sorted);
    });
    return sorted;
  }

  mergeRemoteKhataTransactions(
    remoteTransactions: readonly unknown[],
    replaceAll = false
  ): KhataTransaction[] {
    const validRemote = remoteTransactions.filter(isValidKhataTransactionRecord);
    const mergedMap = new Map<string, KhataTransaction>();
    if (!replaceAll) {
      for (const local of this.getKhataTransactions()) {
        mergedMap.set(local.id, local);
      }
    }
    for (const remote of validRemote) {
      mergedMap.set(remote.id, remote);
    }
    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
    );
    this.runSilentRemoteUpdate(() => {
      this.writeJson(STORAGE_KEYS.KHATA, sorted);
    });
    return sorted;
  }

  private readJson<T>(key: string): T | null {
    try {
      const raw = this.storage.getItem(key);
      if (raw === null) {
        return null;
      }
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  private writeJson<T>(key: string, value: T): void {
    try {
      this.storage.setItem(key, JSON.stringify(value));
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? `Unable to save data to local storage: ${error.message}`
          : 'Unable to save data to local storage.'
      );
    }
  }

  private ensureSeeded(): void {
    const existingProducts = this.readJson<unknown>(STORAGE_KEYS.PRODUCTS);
    if (!Array.isArray(existingProducts)) {
      this.writeJson(STORAGE_KEYS.PRODUCTS, createSeedProducts());
    }

    const existingSettings = this.readJson<unknown>(STORAGE_KEYS.SETTINGS);
    if (!isRecord(existingSettings)) {
      this.writeJson(STORAGE_KEYS.SETTINGS, createDefaultShopSettings());
    }

    const existingCustomers = this.readJson<unknown>(STORAGE_KEYS.CUSTOMERS);
    if (!Array.isArray(existingCustomers)) {
      this.writeJson(STORAGE_KEYS.CUSTOMERS, []);
    }

    const existingInvoices = this.readJson<unknown>(STORAGE_KEYS.INVOICES);
    if (!Array.isArray(existingInvoices)) {
      this.writeJson(STORAGE_KEYS.INVOICES, []);
    }

    const existingHeldBills = this.readJson<unknown>(STORAGE_KEYS.HELD_BILLS);
    if (!Array.isArray(existingHeldBills)) {
      this.writeJson(STORAGE_KEYS.HELD_BILLS, []);
    }

    const existingKhata = this.readJson<unknown>(STORAGE_KEYS.KHATA);
    if (!Array.isArray(existingKhata)) {
      this.writeJson(STORAGE_KEYS.KHATA, []);
    }
  }

  // Products
  listProducts(): Product[] {
    const raw = this.readJson<unknown>(STORAGE_KEYS.PRODUCTS);
    if (!Array.isArray(raw)) {
      const seeded = createSeedProducts();
      this.writeJson(STORAGE_KEYS.PRODUCTS, seeded);
      return seeded;
    }
    return raw.filter(isValidProductRecord).map(sanitizeProduct);
  }

  getProductByBarcode(barcode: string): Product | undefined {
    const normalized = barcode.trim();
    return this.listProducts().find((p) => p.barcode === normalized);
  }

  saveProduct(product: Product): Product {
    const clean = sanitizeProduct({
      ...product,
      updatedAt: new Date().toISOString(),
    });
    const products = this.listProducts();
    const existingIndex = products.findIndex((p) => p.barcode === clean.barcode);
    if (existingIndex >= 0) {
      products[existingIndex] = clean;
    } else {
      products.unshift(clean);
    }
    this.writeJson(STORAGE_KEYS.PRODUCTS, products);
    this.emitCloudMutation({ type: 'upsert_product', product: clean });
    return clean;
  }

  deleteProduct(barcode: string): void {
    const normalized = barcode.trim();
    const filtered = this.listProducts().filter((p) => p.barcode !== normalized);
    this.writeJson(STORAGE_KEYS.PRODUCTS, filtered);
    this.emitCloudMutation({ type: 'delete_product', barcode: normalized });
  }

  adjustStock(barcode: string, delta: number): Product | undefined {
    const normalized = barcode.trim();
    const products = this.listProducts();
    const index = products.findIndex((p) => p.barcode === normalized);
    if (index < 0) {
      return undefined;
    }
    const updated: Product = {
      ...products[index],
      stockQty: Math.max(0, products[index].stockQty + delta),
      updatedAt: new Date().toISOString(),
    };
    products[index] = updated;
    this.writeJson(STORAGE_KEYS.PRODUCTS, products);
    this.emitCloudMutation({ type: 'upsert_product', product: updated });
    return updated;
  }

  resetToSeedProducts(): Product[] {
    const seeded = createSeedProducts();
    this.writeJson(STORAGE_KEYS.PRODUCTS, seeded);
    this.emitCloudMutation({ type: 'replace_products', products: seeded });
    return seeded;
  }

  // Customers
  listCustomers(): Customer[] {
    const raw = this.readJson<unknown>(STORAGE_KEYS.CUSTOMERS);
    return Array.isArray(raw) ? (raw as Customer[]) : [];
  }

  getCustomer(mobile: string): Customer | undefined {
    const normalized = mobile.trim();
    return this.listCustomers().find((c) => c.mobile === normalized);
  }

  saveCustomer(customer: Customer): Customer {
    const customers = this.listCustomers();
    const existingIndex = customers.findIndex((c) => c.mobile === customer.mobile);
    if (existingIndex >= 0) {
      customers[existingIndex] = customer;
    } else {
      customers.unshift(customer);
    }
    this.writeJson(STORAGE_KEYS.CUSTOMERS, customers);
    this.emitCloudMutation({ type: 'upsert_customer', customer });
    return customer;
  }

  // Invoices
  listInvoices(): Invoice[] {
    const raw = this.readJson<unknown>(STORAGE_KEYS.INVOICES);
    return Array.isArray(raw) ? (raw as Invoice[]) : [];
  }

  getInvoice(invoiceId: string): Invoice | undefined {
    return this.listInvoices().find((inv) => inv.invoiceId === invoiceId);
  }

  saveInvoice(invoice: Invoice): Invoice {
    const invoices = this.listInvoices();
    const existingIndex = invoices.findIndex((inv) => inv.invoiceId === invoice.invoiceId);
    if (existingIndex >= 0) {
      invoices[existingIndex] = invoice;
    } else {
      invoices.unshift(invoice);
    }
    this.writeJson(STORAGE_KEYS.INVOICES, invoices);
    this.emitCloudMutation({ type: 'upsert_invoice', invoice });
    return invoice;
  }

  updateInvoice(invoice: Invoice): Invoice {
    return this.saveInvoice(invoice);
  }

  updateInvoiceDeliveryStatus(invoiceId: string, status: DeliveryStatus): Invoice | undefined {
    const invoices = this.listInvoices();
    const index = invoices.findIndex((inv) => inv.invoiceId === invoiceId);
    if (index < 0) {
      return undefined;
    }
    const updated: Invoice = { ...invoices[index], deliveryStatus: status };
    invoices[index] = updated;
    this.writeJson(STORAGE_KEYS.INVOICES, invoices);
    this.emitCloudMutation({ type: 'upsert_invoice', invoice: updated });
    return updated;
  }

  // Held / Parked Bills
  getHeldBills(): HeldBill[] {
    const raw = this.readJson<unknown>(STORAGE_KEYS.HELD_BILLS);
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw
      .filter(isValidHeldBillRecord)
      .sort((a, b) => Date.parse(b.heldAt) - Date.parse(a.heldAt));
  }

  saveHeldBill(bill: HeldBill): HeldBill {
    const bills = this.getHeldBills();
    const existingIndex = bills.findIndex((b) => b.id === bill.id);
    if (existingIndex >= 0) {
      bills[existingIndex] = bill;
    } else {
      bills.unshift(bill);
    }
    bills.sort((a, b) => Date.parse(b.heldAt) - Date.parse(a.heldAt));
    this.writeJson(STORAGE_KEYS.HELD_BILLS, bills);
    this.emitCloudMutation({ type: 'upsert_held_bill', bill });
    return bill;
  }

  deleteHeldBill(id: string): void {
    const filtered = this.getHeldBills().filter((b) => b.id !== id);
    this.writeJson(STORAGE_KEYS.HELD_BILLS, filtered);
    this.emitCloudMutation({ type: 'delete_held_bill', id });
  }

  // Khata / Udhaar Ledger
  getKhataTransactions(customerMobile?: string): KhataTransaction[] {
    const raw = this.readJson<unknown>(STORAGE_KEYS.KHATA);
    if (!Array.isArray(raw)) {
      return [];
    }
    const clean = raw
      .filter(isValidKhataTransactionRecord)
      .sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    if (customerMobile && customerMobile.trim()) {
      const target = customerMobile.trim();
      return clean.filter((tx) => tx.customerMobile === target);
    }
    return clean;
  }

  recordKhataTransaction(tx: KhataTransaction): KhataTransaction {
    const existing = this.getKhataTransactions();
    const existingIndex = existing.findIndex((item) => item.id === tx.id);
    if (existingIndex >= 0) {
      existing[existingIndex] = tx;
    } else {
      existing.unshift(tx);
    }
    existing.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    this.writeJson(STORAGE_KEYS.KHATA, existing);
    this.emitCloudMutation({ type: 'upsert_khata', tx });
    return tx;
  }

  // Settings
  getSettings(): ShopSettings {
    const raw = this.readJson<unknown>(STORAGE_KEYS.SETTINGS);
    return sanitizeSettings(raw);
  }

  saveSettings(settings: ShopSettings): ShopSettings {
    const clean = sanitizeSettings(settings);
    this.writeJson(STORAGE_KEYS.SETTINGS, clean);
    this.emitCloudMutation({ type: 'upsert_settings', settings: clean });
    return clean;
  }

  // Backup & Restore
  exportBackup(): AppBackupPayload {
    return {
      version: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      settings: this.getSettings(),
      products: this.listProducts(),
      customers: this.listCustomers(),
      invoices: this.listInvoices(),
      heldBills: this.getHeldBills(),
      khataTransactions: this.getKhataTransactions(),
    };
  }

  importBackup(payload: AppBackupPayload): {
    productsCount: number;
    customersCount: number;
    invoicesCount: number;
  } {
    const result = validateBackupPayload(payload);
    if (!result.valid) {
      throw new Error(result.error);
    }
    const { settings, products, customers, invoices, heldBills, khataTransactions } = result.payload;
    this.writeJson(STORAGE_KEYS.SETTINGS, settings);
    this.writeJson(STORAGE_KEYS.PRODUCTS, products);
    this.writeJson(STORAGE_KEYS.CUSTOMERS, customers);
    this.writeJson(STORAGE_KEYS.INVOICES, invoices);
    if (heldBills) {
      this.writeJson(STORAGE_KEYS.HELD_BILLS, heldBills);
    }
    if (khataTransactions) {
      this.writeJson(STORAGE_KEYS.KHATA, khataTransactions);
    }
    this.emitCloudMutation({ type: 'import_backup', payload: result.payload });
    return {
      productsCount: products.length,
      customersCount: customers.length,
      invoicesCount: invoices.length,
    };
  }
}

export const localStorageRepo = new LocalStorageRepository();
export const storageRepo: IStorageRepository = localStorageRepo;

