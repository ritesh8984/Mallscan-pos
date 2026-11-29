# MallScan POS — System Architecture Document

**Document Version:** 1.0 (Phase 0 Blueprint)  
**Architectural Principle:** Local-first speed at the retail counter, thin server-side proxy for AI & webhooks, and repository abstraction for seamless future cloud sync.

---

## 1. Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend UI** | React 19 + TypeScript + Tailwind CSS v4 | Component-based SPA optimized for responsive desktop/tablet/mobile counters |
| **Icons** | `lucide-react` | Crisp, consistent iconography (zero raw inline SVGs except barcodes/QR codes) |
| **Barcode Scanning** | `html5-qrcode` + custom HID Keyboard-Wedge listener | Live camera decoding (EAN-13/8, UPC-A, Code-128) + USB/Bluetooth scanner support |
| **Receipts & QR** | `jspdf` + `qrcode` + `@media print` CSS | Downloadable PDF bills, dynamic `upi://pay` QR codes, and thermal print sheets |
| **Server Runtime** | Node.js + Express (`server.ts` with `tsx` & Vite middleware) | Hosts `/api/extract-product` and `/api/send-bill` securely on port `3000` |
| **AI Vision Engine** | `@google/genai` (`gemini-3.5-flash-lite`) | Server-side product label & MRP extraction using strict structured JSON schema |
| **Persistence** | `localStorage` behind `StorageRepository` interface | Instant offline-capable CRUD + JSON Backup/Restore; swappable to Firebase Firestore later |

---

## 2. Folder & File Structure

```text
/
├── docs/                           # Source-of-truth project blueprints & memory ledger
│   ├── PRD.md
│   ├── Requirements.md
│   ├── Architecture.md
│   ├── Design.md
│   ├── Rules.md
│   ├── Phases.md
│   └── Memory.md
├── server/                         # Server-side Express API routes & Gemini/Webhook handlers
│   ├── routes/
│   │   ├── extractProduct.ts       # POST /api/extract-product (Gemini Vision)
│   │   └── sendBill.ts             # POST /api/send-bill (Messaging Webhook Proxy)
│   └── services/
│       └── geminiVision.ts         # @google/genai structured JSON label extractor
├── server.ts                       # Express + Vite dev/prod unified server (Port 3000)
└── src/
    ├── types/                      # Strict TypeScript domain interfaces (no `any`)
    │   └── pos.ts                  # ShopSettings, Product, Customer, CartItem, Invoice
    ├── data/                       # Deterministic seed data
    │   └── seedProducts.ts         # 15 Indian retail SKUs with valid EAN-13 barcodes
    ├── services/                   # Pure business logic & storage abstractions (unit-tested)
    │   ├── storageRepository.ts    # StorageRepository interface + LocalStorageRepository
    │   ├── billingMath.ts          # Cart subtotals, discounts, GST slabs, INR formatting
    │   ├── validators.ts           # +91 mobile regex, barcode format, GSTIN & UPI checks
    │   ├── receiptFormatter.ts     # Plain-text WhatsApp/SMS bill, UPI URI & PDF builder
    │   ├── openFoodFacts.ts        # Tier-2 barcode metadata lookup client
    │   └── deliveryRouter.ts       # Dual-mode Instant vs. Webhook dispatch & fallback
    ├── components/                 # Reusable, modular UI components
    │   ├── layout/                 # Navigation shell, active customer header bar, toasts
    │   ├── pos/                    # MobileGate, CameraScanner, CartPanel, CheckoutModal, ReceiptModal
    │   ├── inventory/              # ProductFormModal, BarcodePrintSheet, UnknownBarcodeModal
    │   └── common/                 # ConfirmDialog, EmptyState, PinLockModal
    ├── pages/                      # Top-level route views
    │   ├── PosCounterPage.tsx
    │   ├── InventoryPage.tsx
    │   ├── BillsHistoryPage.tsx
    │   └── SettingsPage.tsx
    ├── App.tsx                     # Root shell & navigation state
    ├── main.tsx                    # React entry point
    └── index.css                   # Tailwind CSS v4 + print styles
```

---

## 3. End-to-End Data Flow

```text
+-----------------------------------------------------------------------------------+
|  1. CUSTOMER CHECK-IN                                                             |
|  Cashier enters 10-digit mobile (+91) -> Validates ^[6-9]\d{9}$                   |
|  Lookup Customer in StorageRepository -> Lock mobile to active POS session        |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|  2. MULTI-MODE BARCODE CAPTURE (1.2s Cooldown Debounce + Web Audio Beep)          |
|  [Live Camera (html5-qrcode)] | [USB/BT HID Keyboard Wedge] | [Manual Search]     |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|  3. 3-TIER PRODUCT LOOKUP                                                         |
|  Check Local StorageRepository (<50ms)                                            |
|       |                                            |                              |
|     [HIT]                                       [MISS]                            |
|       |                                            v                              |
|       |                              Open UnknownBarcodeModal                     |
|       |                              -> Tier 2: Fetch OpenFoodFacts metadata      |
|       |                              -> Tier 3: Snap Label Photo                  |
|       |                                 POST /api/extract-product (Gemini Vision) |
|       |                              -> Cashier confirms MRP/Details (1-Tap)      |
|       |                              -> Save new Product to StorageRepository     |
|       |                                            |                              |
|       +---------------------+----------------------+                              |
|                             v                                                     |
|  Add / Auto-Increment Product in Live Mall Cart                                   |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|  4. CHECKOUT & INVOICE ENGINE (Button Locked During Execution)                    |
|  Compute Discounts + Optional GST (0/5/12/18%) -> Select UPI (QR) / Cash / Card   |
|  -> Generate Sequential Invoice (INV-YYYY-NNNN)                                   |
|  -> Deduct Stock Qty in StorageRepository -> Update Customer Visit Stats          |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|  5. AUTOMATED BILL DELIVERY ROUTER (Locked +91 Customer Mobile)                   |
|       |                                                      |                    |
|  [Instant Mode (Default)]                           [Webhook Auto-Send Mode]      |
|  Format receipt text                                POST /api/send-bill           |
|  Launch wa.me/91... or sms:+91...                   Forward to MSG91/WA Cloud/etc |
|  + PDF Download + Popup Fallback Button                  |                |       |
|                                                       [200 OK]      [Error/Offline]
|                                                          |                |       |
|                                                   Mark SENT_WEBHOOK   Auto-Fallback
|                                                                       to Instant  |
+-----------------------------------------+-----------------------------------------+
                                          |
                                          v
+-----------------------------------------------------------------------------------+
|  6. HISTORY & RESET                                                               |
|  Invoice stored in Bills History (searchable, 1-tap Resend)                       |
|  Cashier clicks "New Customer" -> Clears cart & unlocks customer gate             |
+-----------------------------------------------------------------------------------+
```

---

## 4. StorageRepository Abstraction

All UI components interact strictly with the `StorageRepository` contract rather than touching `window.localStorage` directly. This decouples the frontend from storage mechanics so Firebase Firestore can replace `LocalStorageRepository` in a future phase without changing page components.

```ts
export interface StorageBackupPayload {
  version: number;
  exportedAt: string;
  settings: ShopSettings;
  products: Product[];
  customers: Customer[];
  invoices: Invoice[];
}

export interface StorageRepository {
  getSettings(): ShopSettings;
  saveSettings(settings: ShopSettings): void;

  listProducts(): Product[];
  getProductByBarcode(barcode: string): Product | undefined;
  upsertProduct(product: Product): Product;
  deleteProduct(productId: string): void;
  deductStock(items: Array<{ productId: string; qty: number }>): void;

  getCustomer(mobile: string): Customer | undefined;
  listCustomers(): Customer[];
  upsertCustomer(customer: Customer): Customer;

  listInvoices(): Invoice[];
  saveInvoice(invoice: Invoice): Invoice;
  updateInvoiceDelivery(
    invoiceId: string,
    status: DeliveryStatus,
    message?: string
  ): void;

  exportBackup(): StorageBackupPayload;
  importBackup(payload: StorageBackupPayload): void;
}
```

---

## 5. Server API Contracts

### A. `POST /api/extract-product`
Extracts Indian retail product label metadata from a captured photo using `@google/genai` (`gemini-3.5-flash-lite`) with structured JSON schema output.

**Request (`application/json`):**
```json
{
  "imageBase64": "<base64-encoded-jpeg-or-png-without-or-with-data-uri>",
  "mimeType": "image/jpeg",
  "barcode": "8901058851427"
}
```

**Success Response (`200 OK`):**
```json
{
  "ok": true,
  "product": {
    "name": "Maggi 2-Minute Masala Noodles",
    "brand": "Nestle",
    "packSize": "70g",
    "mrp": 14,
    "category": "Snacks & Noodles",
    "gstRate": 12,
    "confidence": "HIGH"
  }
}
```

**Error Response (`400` / `500` / `503`):**
```json
{
  "ok": false,
  "error": "Could not extract product label. Please enter details manually."
}
```

---

### B. `POST /api/send-bill`
Server-side webhook proxy that forwards formatted bill payloads to a merchant-configured messaging provider (WhatsApp Cloud API, MSG91, Fast2SMS, or Twilio) without exposing credentials or triggering browser CORS failures.

**Request (`application/json`):**
```json
{
  "webhookUrl": "https://api.example-provider.com/v1/send-receipt",
  "invoiceNumber": "INV-2026-0042",
  "customerMobile": "9876543210",
  "customerName": "Ramesh Sharma",
  "shopName": "Shree Ganesh Supermart",
  "grandTotal": 485.00,
  "formattedText": "*Shree Ganesh Supermart*\nInvoice: INV-2026-0042\n...",
  "items": [
    { "name": "Amul Butter 100g", "qty": 2, "unitPrice": 60, "lineTotal": 120 }
  ]
}
```

**Success Response (`200 OK`):**
```json
{
  "ok": true,
  "providerStatus": 200,
  "message": "Bill dispatched via webhook."
}
```

**Fallback Error Response (`200` or `502` with `fallbackRequired`):**
```json
{
  "ok": false,
  "fallbackRequired": true,
  "error": "Webhook endpoint timed out after 8s. Falling back to Instant Mode."
}
```

---

## 6. Security, Backup & Deployment Readiness

- **Secrets Hygiene:** `GEMINI_API_KEY` and optional `WEBHOOK_AUTH_TOKEN` are loaded via `process.env` exclusively inside `server/`. `.env.example` documents variable names with placeholder values only.
- **SSRF Guard:** `/api/send-bill` validates that `webhookUrl` uses `https://` and blocks `localhost`, `127.0.0.1`, `169.254.*`, `10.*`, and `192.168.*` targets.
- **JSON Backup & Restore:** `StorageRepository.exportBackup()` downloads a timestamped `mallscan-backup-YYYYMMDD.json` file. `importBackup()` validates schema integrity before replacing local records.
- **Production Build & Serving:** `npm run build` compiles the Vite React SPA into `dist/`; `server.ts` mounts Vite middleware in dev (`"dev": "tsx server.ts"`) and serves static `dist/` + `/api/*` on port `3000` in production (`"start": "node server.ts"` or `tsx server.ts`).
