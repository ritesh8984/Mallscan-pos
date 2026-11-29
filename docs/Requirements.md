# MallScan POS — Software Requirements Specification (SRS)

**Document Version:** 1.0 (Phase 0 Blueprint)  
**Scope:** Testable Functional Requirements, Data Schemas, Business Rules, Edge Cases & Performance Targets

---

## 1. Functional Requirements (FR-01 to FR-20)

### A. Customer Check-In & Session Locking
- **FR-01 — Mandatory Customer Mobile Gate:** Before items can be added to a bill, the POS Counter must require a valid 10-digit Indian mobile number (`+91` prefix, matching `^[6-9]\d{9}$`). Optional customer name may be entered.
- **FR-02 — Returning Customer Recognition:** Upon entering a 10-digit mobile number, the system queries `StorageRepository` for prior customer records. If found, it displays a returning-customer indicator (name, total visits, last visit date) and locks the customer to the active billing session.
- **FR-03 — Session Lock & Explicit Change:** Once locked, the customer's `+91` mobile number persists in the POS header until checkout completes or the cashier explicitly clicks **Change Customer** (with confirmation if the cart is non-empty).

### B. Multi-Mode Barcode Scanning
- **FR-04 — Live Camera Scanner:** Supports live barcode scanning via `html5-qrcode` for EAN-13, EAN-8, UPC-A, and Code-128 formats, with rear/front camera selector, start/stop toggle, visual scan-success flash, and Web Audio confirmation beep.
- **FR-05 — USB / Bluetooth HID Keyboard-Wedge Listener:** A global keydown listener detects rapid hardware barcode scanner input (inter-keystroke interval `< 50ms`, minimum 6 characters terminated by `Enter`) without interfering with focused text inputs.
- **FR-06 — Manual Barcode & Name Quick Search:** Provides an instant search box on the POS Counter to find products by barcode digits, product name, or brand, with 1-tap add-to-cart.

### C. Inventory Management & Printable Barcodes
- **FR-07 — Seeded Indian Retail Catalog:** First-time launch initializes 15 realistic Indian retail SKUs (e.g., Amul Butter, Maggi Masala, Tata Salt, Parle-G, Aashirvaad Atta, Colgate, Surf Excel, Dairy Milk) with valid EAN-13 barcodes, realistic MRP/selling prices in `₹`, GST slabs, and stock quantities.
- **FR-08 — Inventory CRUD:** Cashiers can create, search, filter (All / Low Stock / Out of Stock), edit, and delete products, including barcode, name, brand, pack size, category, MRP, selling price, GST rate, and stock quantity.
- **FR-09 — Printable Test Barcodes Sheet:** Inventory includes a dedicated printable sheet rendering crisp SVG barcodes for shop SKUs so store staff (and testers) can scan them immediately with a phone camera or handheld scanner.

### D. 3-Tier Lookup & AI Vision Fallback
- **FR-10 — OpenFoodFacts Metadata Lookup:** When a scanned barcode is not in local inventory, the app opens the **Unknown Barcode Modal** and queries OpenFoodFacts asynchronously to pre-fill product name, brand, and quantity if found.
- **FR-11 — Server-Side Gemini Vision "Snap-to-Add":** Inside the Unknown Barcode Modal, the cashier can capture or upload a product label photo. The client sends the compressed image to `POST /api/extract-product`, where the server invokes Gemini Vision (`gemini-3.5-flash-lite`) with a strict JSON schema to return `{ name, brand, packSize, mrp, category, gstRate, confidence }`.
- **FR-12 — Permanent Save & Immediate Cart Addition:** The cashier reviews/edits pre-filled fields and taps **Save & Add to Cart**, permanently persisting the new SKU to `StorageRepository` and adding 1 unit to the active cart.

### E. Live Mall Cart & Billing Engine
- **FR-13 — Auto-Increment Cart & Line Controls:** Scanning an item already in the cart increments its quantity by `+1` instead of creating a duplicate row. Each line supports `-` / `+` quantity buttons, item removal, and per-item discount (`₹` or `%`).
- **FR-14 — Tax (GST) & Bill Totals Calculation:** Pure calculation service computes line subtotals, item discounts, bill-level discount, taxable value, CGST + SGST breakdown per GST slab (`0%`, `5%`, `12%`, `18%`), round-off, and grand total in `₹`. Respects the shop-level `gstEnabled` toggle (when disabled, GST computes as `₹0.00`).
- **FR-15 — Payment Mode & Dynamic UPI QR Code:** Checkout supports `UPI`, `CASH`, and `CARD`. Selecting `UPI` generates a scannable QR code encoded with `upi://pay?pa=<shopUpiId>&pn=<shopName>&am=<grandTotal>&cu=INR&tn=<invoiceNo>`.
- **FR-16 — Sequential Invoice Generation & Stock Deduction:** Confirming payment generates a sequential invoice number (`INV-YYYY-NNNN`), persists the `Invoice` record, updates the `Customer` visit count and total spend, and deducts sold quantities from inventory.

### F. Receipts, Automated Delivery & History
- **FR-17 — Thermal Preview, Print & PDF Download:** Post-checkout Receipt Modal renders a clean monospace thermal receipt preview, supports browser `@media print`, and generates a downloadable PDF via `jspdf`.
- **FR-18 — Dual-Mode Automated Bill Delivery:**
  - **Instant Mode (Default):** Auto-formats a concise itemized bill message and launches WhatsApp (`https://wa.me/91<mobile>?text=...`) or SMS (`sms:+91<mobile>?body=...`) targeting the locked customer number.
  - **Webhook Auto-Send Mode:** When enabled in Settings, posts the structured receipt payload to `POST /api/send-bill`, which forwards it to the configured messaging provider webhook. Automatically falls back to Instant Mode on timeout or failure.
- **FR-19 — Bills History & 1-Tap Resend:** Dedicated Bills History page displays Daily Sales Summary cards (Total Sales `₹`, Bills Count, Average Basket Value, Payment Mode split), search by customer mobile or invoice number, expandable bill details, PDF re-download, and 1-tap **Resend Bill**.
- **FR-20 — Shop Settings & JSON Backup/Restore:** Settings page configures Shop Name, Address, Phone, GSTIN, GST-Enabled toggle, UPI ID, Delivery Mode (Instant WhatsApp / Instant SMS / Webhook URL), optional 4-digit Settings PIN lock, and 1-click JSON Export / Import backup restoration.

---

## 2. User Roles & Permissions

| Role | Scope in MVP | Protected Actions |
| :--- | :--- | :--- |
| **Shopkeeper / Cashier** | Full access to POS Counter, Inventory, Bills History, and Settings | Optional 4-digit numeric PIN lock (`settingsPin`) can be enabled in Settings to guard Inventory edits/deletes, Settings changes, and Backup Restore from counter staff |

---

## 3. Core Business Rules

1. **1.2-Second Scan Cooldown (`SCAN_COOLDOWN_MS = 1200`):** The same barcode cannot trigger two consecutive cart additions within 1,200 ms, preventing accidental double-billing from continuous camera frames.
2. **Checkout Lock:** The **Complete Bill & Send** button must enter a disabled/locking state (`isCheckingOut = true`) immediately on click and remain locked until invoice persistence completes, guaranteeing zero duplicate invoices.
3. **Non-Blocking Low/Zero Stock Warning:** If `product.stockQty <= product.lowStockThreshold` (amber warning) or `product.stockQty <= 0` (rose warning), the UI displays an explicit stock warning badge, but **never blocks** the cashier from overriding and completing an in-person sale. Stock floor is clamped at `0` on deduction (or tracks negative if overridden — MVP clamps stored stock at `0` while recording actual sold quantity on the invoice).
4. **Strict INR Currency Formatting:** All monetary values display in Indian Rupees (`₹`) formatted to 2 decimal places (`₹1,245.50`) using `font-mono tabular-nums`.
5. **Price Integrity:** `sellingPrice` must be `>= 0` and `<= mrp` (with a soft warning if `sellingPrice > mrp`, since Indian packaged goods cannot legally exceed MRP).

---

## 4. Exact Data Schemas & Validations

```ts
export type GstRate = 0 | 5 | 12 | 18;
export type PaymentMode = 'UPI' | 'CASH' | 'CARD';
export type DeliveryMode = 'INSTANT_WHATSAPP' | 'INSTANT_SMS' | 'WEBHOOK_API';
export type DeliveryStatus = 'SENT_WEBHOOK' | 'OPENED_INSTANT' | 'FALLBACK_INSTANT' | 'FAILED' | 'PENDING';

export interface ShopSettings {
  shopName: string;          // Non-empty, max 80 chars
  address: string;           // Optional, max 200 chars
  phone: string;             // Validated Indian mobile or landline
  gstin?: string;            // Optional 15-char GSTIN regex: ^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$
  gstEnabled: boolean;       // Default: true (can toggle off for non-GST shops)
  upiId?: string;            // Optional VPA regex: ^[\w.\-]{2,256}@[a-zA-Z]{2,64}$
  deliveryMode: DeliveryMode;
  webhookUrl?: string;       // Optional HTTPS URL when deliveryMode === 'WEBHOOK_API'
  invoicePrefix: string;     // Default: 'INV'
  nextInvoiceSeq: number;    // Monotonic integer >= 1
  settingsPin?: string;      // Optional 4-digit PIN: ^\d{4}$
  receiptFooter: string;     // Default: 'Thank you for shopping with us!'
}

export interface Product {
  id: string;                // UUID
  barcode: string;           // Validated EAN-8 / EAN-13 / UPC-A / Code-128 (4-32 alphanumeric)
  name: string;              // Required, 2-100 chars
  brand: string;             // Optional, default ''
  packSize: string;          // e.g., '500g', '1L', '100ml'
  category: string;          // e.g., 'Dairy', 'Snacks', 'Staples', 'Personal Care'
  mrp: number;               // Non-negative number >= 0
  sellingPrice: number;      // Non-negative number >= 0
  gstRate: GstRate;          // 0 | 5 | 12 | 18
  stockQty: number;          // Integer >= 0
  lowStockThreshold: number; // Integer >= 0 (default 5)
  source: 'SEED' | 'MANUAL' | 'OPENFOODFACTS' | 'GEMINI_VISION';
  createdAt: string;         // ISO 8601 timestamp
  updatedAt: string;         // ISO 8601 timestamp
}

export interface Customer {
  mobile: string;            // Primary key: strict 10-digit Indian mobile ^[6-9]\d{9}$
  name?: string;             // Optional customer name
  visitCount: number;        // Integer >= 0
  totalSpent: number;        // Cumulative INR >= 0
  lastVisitAt?: string;      // ISO 8601 timestamp
}

export interface CartItem {
  productId: string;
  barcode: string;
  name: string;
  packSize: string;
  mrp: number;
  unitPrice: number;         // Selling price at time of scan
  qty: number;               // Integer >= 1
  discountAmount: number;    // Per-line total discount in INR >= 0
  gstRate: GstRate;
}

export interface Invoice {
  id: string;                // UUID
  invoiceNumber: string;     // e.g., 'INV-2026-0001'
  createdAt: string;         // ISO 8601 timestamp
  customerMobile: string;    // Locked 10-digit mobile ^[6-9]\d{9}$
  customerName?: string;
  items: CartItem[];
  subtotal: number;          // Sum of (unitPrice * qty)
  itemDiscountTotal: number; // Sum of per-line discounts
  billDiscount: number;      // Additional bill-level discount in INR
  taxableAmount: number;     // Net pre-tax or base value
  cgstTotal: number;         // Half of GST when gstEnabled
  sgstTotal: number;         // Half of GST when gstEnabled
  gstTotal: number;          // cgstTotal + sgstTotal
  roundOff: number;          // Nearest ₹ rounding delta
  grandTotal: number;        // Final payable amount in INR
  paymentMode: PaymentMode;
  deliveryModeUsed: DeliveryMode;
  deliveryStatus: DeliveryStatus;
  deliveryMessage?: string;  // Error or confirmation summary
}
```

### Validation Regex Constants
- **Indian Mobile Number:** `/^[6-9]\d{9}$/` (formatted with `+91 ` display prefix).
- **Barcode Formats:**
  - EAN-13: `/^\d{13}$/`
  - EAN-8: `/^\d{8}$/`
  - UPC-A: `/^\d{12}$/`
  - Code-128 / Shop SKU: `/^[A-Za-z0-9\-_.]{4,32}$/`
- **Non-Negative Price:** `Number.isFinite(val) && val >= 0 && val <= 9999999`

---

## 5. Error Handling & Edge Cases

| Scenario | Expected System Behavior |
| :--- | :--- |
| **Camera Permission Denied / No Camera** | Catch `NotAllowedError` / `NotFoundError`, display a clear inline recovery banner with instructions to grant permission, and highlight Manual Search + USB Scanner input so billing continues uninterrupted. |
| **Blurry or Unreadable Label Photo (Gemini Vision)** | If Gemini returns low confidence or empty fields, show a warning toast (*"Could not read label clearly — please verify or enter details manually"*) and keep all form inputs editable. |
| **Offline / Network Error During AI Extraction** | Catch `fetch` error cleanly, inform cashier that AI extraction requires internet, and allow immediate manual SKU creation. |
| **Browser Popup Blocker on WhatsApp Auto-Open** | Detect `null` return from window launch / navigation guard; show an immediate amber notice inside the Receipt Modal with a direct `<a href="https://wa.me/...">` button for 1-tap manual dispatch. |
| **Empty Cart Checkout Attempt** | Disable Checkout button when `cart.length === 0`; guard checkout handler to reject empty carts with a toast notification. |
| **Invalid Barcode Scan** | Ignore control/whitespace strings `< 4` chars; notify with a subtle toast if an unsupported barcode payload is scanned. |
| **Webhook Dispatch Timeout / 5xx Failure** | Server proxy enforces an 8-second `AbortController` timeout. On failure, returns `{ ok: false, fallbackRequired: true }` so the client automatically transitions to Instant WhatsApp/SMS Mode and records `deliveryStatus: 'FALLBACK_INSTANT'`. |
| **Corrupted `localStorage` JSON** | Wrap all reads in `try/catch`; fall back safely to defaults without crashing the React tree and notify the user via toast. |

---

## 6. Security & Performance Targets

### Security Requirements
- **Zero Client Secrets:** `GEMINI_API_KEY`, webhook auth tokens, and messaging credentials must strictly reside in server-side `process.env` and never appear in `src/` or Vite `VITE_*` variables.
- **Input Validation & Sanitization:** Validate payload sizes (e.g., max 4MB base64 image on `/api/extract-product`), validate webhook URLs against SSRF risks (HTTPS only, reject private/loopback IP ranges), and render all text via React JSX bindings (no raw HTML injection).

### Performance Targets
- **Local Barcode Lookup:** `< 50 ms` from decoded string to cart update.
- **5-Item Billing Cycle:** `< 15 seconds` end-to-end for a trained cashier.
- **Initial Bundle Load:** `< 2 seconds` on standard 4G Indian mobile network.
- **Camera Frame Responsiveness:** Maintain `>= 10 fps` scan decoding on mid-range Android smartphones without freezing cart interactions.
