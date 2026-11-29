export type GstSlab = 0 | 5 | 12 | 18;

export type DeliveryMode = 'whatsapp_instant' | 'sms_instant' | 'webhook_api';

export type PaidNowMethod = 'upi' | 'cash' | 'card';

export type PaymentMethod = PaidNowMethod | 'khata';

export type DeliveryStatus = 'sent' | 'opened' | 'failed' | 'pending';

export type KhataEntryType =
  | 'credit_sale'
  | 'payment_received'
  | 'return_adjustment'
  | 'manual_credit';

export interface KhataTransaction {
  id: string;
  customerMobile: string;
  timestamp: string;
  type: KhataEntryType;
  amount: number;
  paymentMethod?: PaymentMethod;
  invoiceId?: string;
  note?: string;
  balanceAfter: number;
}

export type ProductCategory =
  | 'Snacks & Biscuits'
  | 'Beverages'
  | 'Dairy & Staples'
  | 'Personal Care'
  | 'Household'
  | 'Health & Supplements'
  | 'Stationery'
  | 'Other';

export const PRODUCT_CATEGORIES: readonly ProductCategory[] = [
  'Snacks & Biscuits',
  'Beverages',
  'Dairy & Staples',
  'Personal Care',
  'Household',
  'Health & Supplements',
  'Stationery',
  'Other',
] as const;

export const GST_SLABS: readonly GstSlab[] = [0, 5, 12, 18] as const;

export interface Product {
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  category: string;
  mrp: number;
  price: number;
  gstRate: GstSlab;
  stockQty: number;
  lowStockThreshold: number;
  updatedAt: string;
}

export interface Customer {
  mobile: string;
  name?: string;
  totalVisits: number;
  totalSpent: number;
  lastVisit: string;
  /** Positive balance in INR means the customer owes the shop (Udhaar/Khata due). */
  creditBalance?: number;
}

export interface CartItem {
  barcode: string;
  name: string;
  packSize?: string;
  unitPrice: number;
  mrp: number;
  gstRate: GstSlab;
  quantity: number;
  discountAmount: number;
  lineTotal: number;
}

export type ReturnReason =
  | 'Customer Changed Mind'
  | 'Damaged / Defective'
  | 'Expired'
  | 'Wrong Item'
  | 'Other';

export const RETURN_REASONS: readonly ReturnReason[] = [
  'Customer Changed Mind',
  'Damaged / Defective',
  'Expired',
  'Wrong Item',
  'Other',
] as const;

export type InvoiceReturnStatus = 'none' | 'partial' | 'full';

export interface InvoiceReturnItem {
  barcode: string;
  name: string;
  returnedQty: number;
  refundAmount: number;
  restocked: boolean;
}

export interface InvoiceReturnRecord {
  returnId: string;
  timestamp: string;
  items: InvoiceReturnItem[];
  totalRefund: number;
  refundMethod: PaymentMethod;
  reason: ReturnReason;
}

export interface Invoice {
  invoiceId: string;
  timestamp: string;
  customerMobile: string;
  customerName?: string;
  items: CartItem[];
  subtotal: number;
  discountTotal: number;
  taxTotal: number;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  /** Amount collected immediately at checkout (equals grandTotal for non-Khata bills). */
  amountPaid?: number;
  /** Portion added to Customer Khata / Udhaar at checkout (0 for fully paid bills). */
  creditDue?: number;
  /** Method used for the immediate partial payment when paymentMethod === 'khata'. */
  paidNowMethod?: PaidNowMethod;
  /** Snapshot of the customer's total pending Khata balance right after this bill. */
  khataBalanceAfter?: number;
  deliveryMode: DeliveryMode;
  deliveryStatus: DeliveryStatus;
  returns?: InvoiceReturnRecord[];
  refundedTotal?: number;
  returnStatus?: InvoiceReturnStatus;
}

export interface HeldBillCustomer {
  isGuest: boolean;
  mobile: string;
  name: string;
  isReturning?: boolean;
  totalVisits?: number;
  totalSpent?: number;
}

export interface HeldBill {
  id: string;
  heldAt: string;
  customer: HeldBillCustomer;
  items: CartItem[];
  billDiscount: BillDiscount;
  note?: string;
  grandTotal: number;
}

export interface ShopSettings {
  shopName: string;
  address: string;
  phone: string;
  gstin: string;
  enableGst: boolean;
  upiId: string;
  invoicePrefix: string;
  nextInvoiceNumber: number;
  deliveryMode: DeliveryMode;
  autoSendOnCheckout: boolean;
  webhookUrl: string;
  webhookApiKey: string;
  ownerPinEnabled?: boolean;
  ownerPinHash?: string;
  pinProtectSettings?: boolean;
  pinProtectInventoryEdit?: boolean;
  pinProtectRefunds?: boolean;
  pinProtectRevenue?: boolean;
}

export interface AppBackupPayload {
  version: number;
  exportedAt: string;
  settings: ShopSettings;
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
  heldBills?: HeldBill[];
  khataTransactions?: KhataTransaction[];
}

export type AppRoute = 'pos' | 'inventory' | 'history' | 'khata' | 'settings' | 'docs';

export type ExtractionConfidence = 'high' | 'medium' | 'low';

export interface ExtractedProductData {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  mrp: number;
  suggestedGstRate: GstSlab;
  confidence: ExtractionConfidence;
  notes: string;
}

export interface ExtractProductApiResponse {
  success: boolean;
  data?: ExtractedProductData;
  error?: string;
}

export interface OpenFoodFactsProduct {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  imageUrl?: string;
}

export type BillDiscountType = 'flat' | 'percent';

export interface BillDiscount {
  type: BillDiscountType;
  value: number;
}

export interface GstSlabBreakdown {
  rate: GstSlab;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalGst: number;
  lineTotal: number;
}

export interface CartSummary {
  totalUnits: number;
  uniqueLines: number;
  subtotal: number;
  itemDiscountTotal: number;
  netAfterItemDiscounts: number;
  billDiscountAmount: number;
  discountTotal: number;
  taxableTotal: number;
  cgstTotal: number;
  sgstTotal: number;
  taxTotal: number;
  grandTotal: number;
  mrpSavings: number;
  totalSavings: number;
  gstEnabled: boolean;
  gstSlabs: GstSlabBreakdown[];
}

export type CsvImportMode = 'restock' | 'replace';

export interface CsvParsedProductRow {
  rowNumber: number;
  barcode: string;
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  mrp: number;
  price: number;
  gstRate: GstSlab;
  stockQty: number;
}

export interface CsvRowError {
  rowNumber: number;
  barcode: string;
  name: string;
  reasons: string[];
}

export interface CsvParseResult {
  validRows: CsvParsedProductRow[];
  errorRows: CsvRowError[];
  totalDataRows: number;
}

export interface SupplierBillExtractedItem {
  name: string;
  brand: string;
  packSize: string;
  category: ProductCategory;
  qty: number;
  mrp: number;
  sellingPrice: number;
  gstRate: GstSlab;
}

export interface SupplierBillExtractionPayload {
  items: SupplierBillExtractedItem[];
  notes: string;
}

export interface ExtractSupplierBillApiResponse {
  success: boolean;
  data?: SupplierBillExtractionPayload;
  error?: string;
}

export type SalesDateRange = 'today' | 'last_7_days' | 'all';

export interface SendBillApiResponse {
  ok: boolean;
  statusCode: number;
  message: string;
}

export type DeliveryChannel = DeliveryMode | 'guest';

export interface DeliveryDispatchResult {
  status: DeliveryStatus;
  channel: DeliveryChannel;
  message: string;
  formattedBill: string;
  pdfUrl?: string;
  popupBlocked?: boolean;
  directUrl?: string;
  fallbackWhatsAppUrl?: string;
  fallbackSmsUrl?: string;
  updatedInvoice?: Invoice;
}

