# MallScan POS — Project Memory & Context Ledger

**Project Status:** `All Phases Complete (0–6D + 6A) — MallScan POS v2.0 Production Complete (Zero-Cost Retail Counter POS + Offline PWA + Firebase Spark Multi-Device Cloud Sync)`  
**Last Updated:** Phase 6A (Final) — ₹0 Firebase Spark Multi-Device Cloud Sync  
**Next Step:** `Production Ready — Ready for Deployment or Custom Feature Requests`

---

## 1. Active Tech Stack

- **Frontend:** React 19, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, `jsbarcode`, `barcode-detector` (ZXing-WASM), `qrcode`, `jspdf`, Web Crypto API (`SHA-256` PIN hashing), PWA Web App Manifest + Offline Service Worker (`mallscan-pos-shell-v1`), Modular Firebase Web SDK (`firebase/app`, `firebase/auth`, `firebase/firestore` Spark ₹0 tier with `persistentLocalCache`)
- **Backend Runtime:** Unified Express + Vite server (`server.ts`, port `3000`, `8mb` JSON body limit) + `@google/genai` (`gemini-3.5-flash-lite`) + SSRF-hardened outbound webhook proxy (`POST /api/send-bill`) + 7-day temporary hosted PDF receipt service (`POST/GET /api/receipts`)
- **Persistence Strategy:** Local-first `IStorageRepository` (`LocalStorageRepository` using `mallscan_pos_v1_*` keys for `< 5ms` offline counter reads + JSON Backup/Restore) with optional plug-and-play Firebase Firestore real-time multi-device mirroring (`shops/{uid}/*`) and offline write queueing

---

## 2. Project File Map

### Documentation (`/docs`)
- `docs/PRD.md`, `Requirements.md`, `Architecture.md`, `Design.md`, `Rules.md`, `Phases.md`, `Memory.md`

### PWA Manifest, Icons & Offline Service Worker (`public/`, `index.html`)
- `public/manifest.json` — Complete installable Web App Manifest (`MallScan POS — Smart Retail Billing`, `standalone`, `#4F46E5` theme, `#F8FAFC` background, `192x192`, `512x512`, and padded maskable `512x512` PNG icons)
- `public/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` — Valid indigo `#4F46E5` PNG app icons with white barcode-scan emblem and safe-zone padding
- `public/sw.js` — Safe versioned Service Worker (`mallscan-pos-shell-v1`) using Network-First with Cache Fallback for SPA navigation & static/WASM assets while strictly bypassing `/api/*`, non-GET requests, Vite HMR internals, and external APIs
- `index.html` — PWA `<link rel="manifest">`, `theme-color`, `apple-mobile-web-app-capable`, and PNG `apple-touch-icon` meta tags

### Server Layer (`server.ts`, `server/`)
- `server.ts` — Unified Express + Vite dev/prod server on port `3000` with `8mb` JSON body limit, `/api/health`, `/api/extract-product`, `/api/extract-supplier-bill`, `/api/read-barcode`, `/api/send-bill`, `/api/receipts`, and structured JSON error middleware
- `server/routes/extractProduct.ts` — Express `POST /api/extract-product` route validating request payloads (`400`) and returning clean user-friendly `503` JSON errors if `GEMINI_API_KEY` is missing or Gemini fails
- `server/routes/extractSupplierBill.ts` — Express `POST /api/extract-supplier-bill` route extracting wholesale purchase invoice line items via Gemini Vision with strict base64/MIME/5MB validation (`400`) and clean `503` fallbacks
- `server/routes/readBarcode.ts` — Express `POST /api/read-barcode` backup route reading printed 1D/2D barcode digits from low-res virtual webcam Snap Frame / Barcode Photo captures via `gemini-3.5-flash-lite`
- `server/routes/receipts.ts` — Express `POST /api/receipts` & `GET /api/receipts/:invoiceId/:token.pdf` hosted PDF receipt service storing `%PDF-` validated files (`<= 2 MB`) in `os.tmpdir()/mallscan-receipts` with 16-byte random hex tokens, path confinement, and 7-day TTL cleanup
- `server/services/receiptHostUtils.ts` (+ `receiptHostUtils.test.ts`) — Pure receipt upload validator, path-confined `ReceiptFileStore`, and 7-day TTL sweep
- `server/routes/sendBill.ts` — Express `POST /api/send-bill` webhook proxy enforcing strict `https://` + anti-SSRF hostname/IP/DNS validation, optional `Authorization: Bearer` forwarding (never logged), optional `pdfUrl`/`pdfBase64`/`pdfFilename` forwarding, `redirect: 'error'`, and 6-second `AbortController` timeout
- `server/services/sendBillUtils.ts` (+ `sendBillUtils.test.ts`) — Pure URL/IPv4/IPv6 private-range validator, DNS public-host resolver (`assertPublicWebhookHost`), and payload sanitizer
- `server/services/geminiVision.ts` — Server-side `@google/genai` (`gemini-3.5-flash-lite`) Vision extractors for product labels (`extractProductFromImage`), supplier bills (`extractSupplierBillFromImage`), and printed barcode digits (`readBarcodeFromImage`)
- `server/services/productExtractionUtils.ts` (+ `productExtractionUtils.test.ts`) — Pure label payload validator and response sanitizer
- `server/services/supplierBillUtils.ts` (+ `supplierBillUtils.test.ts`) — Pure supplier-bill request validator and line-item sanitizer
- `server/services/barcodeReadUtils.ts` (+ `barcodeReadUtils.test.ts`) — Pure barcode-frame request validator and barcode response sanitizer

### Data Types & Seed Catalog (`src/types/`, `src/data/`)
- `src/types/pos.ts` — Strict TypeScript interfaces (`GstSlab`, `DeliveryMode`, `PaidNowMethod`, `PaymentMethod` including `'khata'`, `DeliveryStatus`, `Product`, `Customer` with optional `creditBalance`, `CartItem`, `Invoice` with optional `returns`/`refundedTotal`/`returnStatus` & `amountPaid`/`creditDue`/`paidNowMethod`/`khataBalanceAfter`, `KhataEntryType`, `KhataTransaction`, `InvoiceReturnItem`, `InvoiceReturnRecord`, `InvoiceReturnStatus`, `ReturnReason`, `HeldBill`, `ShopSettings` with `autoSendOnCheckout` & Owner PIN protection fields, `AppBackupPayload` with `khataTransactions`, `AppRoute` including `'khata'`, `ExtractedProductData`, `OpenFoodFactsProduct`, `BillDiscount`, `CartSummary`, `CsvParseResult`, `SupplierBillExtractedItem`, `SalesDateRange`, `DeliveryDispatchResult`, `SendBillApiResponse`)
- `src/data/seedProducts.ts` — 15 Indian retail SKUs with valid GS1 India (`890`) EAN-13 check digits (including 2 low-stock and 1 out-of-stock item)

### Pure Business Services & Unit Tests (`src/services/`)
- `src/services/firebaseConfig.ts` (+ `firebaseConfig.test.ts`) — Phase 6A plug-and-play Firebase runtime initializer loading the built-in AI Studio `firebase-applet-config.json` (including named `firestoreDatabaseId`) or optional shopkeeper-pasted `localStorage` override (`mallscan_pos_v1_firebase_config`) without requiring any `VITE_FIREBASE_*` environment variables, plus eval-free JS/JSON snippet parser, strict field validator, and Firestore `persistentLocalCache({ tabManager: persistentMultipleTabManager() })` setup
- `src/services/cloudSyncService.ts` (+ `cloudSyncService.test.ts`) — Phase 6A quota-friendly Firestore multi-device sync engine scoped strictly to `shops/{uid}/*` (`meta/settings`, `products`, `customers`, `invoices`, `heldBills`, `khata`), outbound `LocalStorageRepository` mirroring, inbound `onSnapshot` listeners (capped at latest 250 invoices/khata), chunked `writeBatch` (`<= 400` ops) full push (`pushAllLocalToCloud`), full pull (`pullAllCloudToLocal`), structured `FirestoreErrorInfo` diagnostics, and live `mallscan:sync-updated` event dispatch
- `src/services/pwaService.ts` (+ `pwaService.test.ts`) — Phase 6D safe `/sw.js` registration (`try/catch`), cache status inspection, standalone/iOS detection, and unit-tested Service Worker bypass rules
- `src/services/khataService.ts` (+ `khataService.test.ts`) — Phase 6C pure Customer Khata / Udhaar ledger service (`addCreditToKhata`, `recordKhataPayment` with non-negative clamp, `buildKhataReminderWhatsAppUrl` with shop UPI ID, `buildKhataPaymentReceiptWhatsAppUrl` with settled state, IST `computeKhataKpis`, and formula-safe `serializeKhataToCsv`/`downloadKhataCsv`)
- `src/services/pinAuthService.ts` (+ `pinAuthService.test.ts`) — Phase 6B 4-digit Owner PIN validation, Web Crypto `SHA-256` hashing (`"mallscan-pos-v1-pin:"` salt), and constant-time hash verification (zero plaintext storage)
- `src/services/returnService.ts` (+ `returnService.test.ts`) — Phase 6B pro-rata return/refund engine accounting for item & bill-level discounts with exact remainder allocation, inventory auto-restock (`Damaged / Defective` & `Expired` auto-unrestocked by default), clamped customer `totalSpent` deduction, and WhatsApp refund note formatter
- `src/services/billFormatter.ts` (+ `billFormatter.test.ts`) — Compact WhatsApp/SMS digital receipt formatter (`formatBillForMessaging`) and historical `reconstructCartSummaryFromInvoice()` helper
- `src/services/deliveryRouter.ts` (+ `deliveryRouter.test.ts`) — Dual-mode automated bill delivery router (`buildWhatsAppUrl`, `buildSmsUrl`, `dispatchBillToCustomer`, `testWebhookConnection`) supporting Instant WhatsApp, Instant SMS, and Webhook API with popup-block & offline fallback handling
- `src/services/salesAnalytics.ts` (+ `salesAnalytics.test.ts`) — IST (`Asia/Kolkata`) calendar date-range filtering (`today`, `last_7_days`, `all`), search/payment/delivery filtering, 4-KPI aggregation (`computeSalesKpis` computing Net Revenue = Gross Revenue − Refunds and net payment splits), and formula-safe Sales CSV exporter (`serializeSalesToCsv`, `downloadSalesCsv`)
- `src/services/csvInventoryService.ts` (+ `csvInventoryService.test.ts`) — RFC-4180 CSV parser (`parseInventoryCsv`), sample template downloader, formula-safe CSV exporter, and `buildCsvImportPlan` (`restock` vs `replace`)
- `src/services/billingEngine.ts` (+ `billingEngine.test.ts`) — Pure Indian GST-inclusive billing calculator (`calculateCartSummary`) with 2-decimal rounding, item & flat/% bill discounts, proportional bill-discount allocation across GST slabs (`0%`, `5%`, `12%`, `18%`), 50/50 CGST/SGST extraction, GST-off mode, and MRP + discount savings
- `src/services/invoiceService.ts` (+ `invoiceService.test.ts`) — Atomic `finalizeCheckout()` generating sequential zero-padded invoice IDs, persisting immutable `Invoice` records, deducting `Product.stockQty` (clamped `>= 0`), and updating customer stats
- `src/services/checkoutUtils.ts` (+ `checkoutUtils.test.ts`) — Pure NPCI UPI URI builder, cash tender evaluator, ASCII `Rs.` PDF currency formatter, IST date/time formatter, and channel/payment labels
- `src/services/pdfReceiptService.ts` (+ `pdfReceiptService.test.ts`) — Dynamic-height 80mm thermal PDF receipt generator via `jspdf` using ASCII `Rs.` formatting + `generateInvoicePdfAsset()`
- `src/services/barcodeUtils.ts` (+ `barcodeUtils.test.ts`) — GS1 Modulo-10 check-digit math, `generateInternalEan13`, `formatINR`, `+91`/GSTIN/UPI validators, inventory KPI metrics
- `src/services/storageRepo.ts` (+ `storageRepo.test.ts`) — `IStorageRepository` + `LocalStorageRepository` with auto-seeding, safe JSON parsing, `updateInvoice`, `getHeldBills`/`saveHeldBill`/`deleteHeldBill`, PIN settings sanitization, `exportBackup()`, `importBackup()`, and `resetToSeedProducts()`
- `src/services/posScannerLogic.ts` (+ `posScannerLogic.test.ts`) — 1.2s per-barcode cooldown logic, `+91 XXXXX XXXXX` formatting, HID burst validator, and cart helpers
- `src/services/soundFeedback.ts` — Zero-asset Web Audio API scanner success beep and error double-tone with persisted mute toggle
- `src/services/imageUtils.ts` — Offscreen `<canvas>` compression and Gemini Vision API clients
- `src/services/openFoodFactsService.ts` (+ `openFoodFactsService.test.ts`) — Tier-2 OpenFoodFacts v2 lookup with 4-second timeout
- `src/services/stockInwardWizardLogic.ts` (+ `stockInwardWizardLogic.test.ts`) — Pure 3-step Stock Inward Wizard state transitions, front-of-pack AI extraction pre-fill, back-label MRP-only merge, and draft validation
- `src/services/docsRegistry.ts` & `src/services/markdownParser.ts` (+ `markdownParser.test.ts`) — Blueprint Docs reader

### Custom Hooks (`src/hooks/`)
- `src/hooks/useHardwareScanner.ts` — Global USB/Bluetooth HID keyboard-wedge scanner listener (`< 55ms` inter-key gap, `>= 6` chars + `Enter`) ignoring editable elements
- `src/hooks/useOnlineStatus.ts` — Phase 6D live browser `online`/`offline` connectivity hook
- `src/hooks/usePwaInstall.ts` — Phase 6D `beforeinstallprompt` capture, standalone display-mode detection, and iOS Safari detection hook

### Layout, Modals & POS Components (`src/components/`)
- `src/components/CloudSyncContext.tsx`, `CloudSyncSettingsCard.tsx` — Phase 6A zero-config Firebase Auth (Email/Password + Google Sign-In) & real-time Firestore sync context plus 3-state Settings UI (3-step Spark ₹0 guide + snippet parser, Sign-In/Sign-Up form, Active Sync Push/Pull/Sign-Out/Disconnect controls, and collapsible copy-paste Firestore Security Rules box)
- `src/components/NavShell.tsx`, `PwaStatusBar.tsx`, `ToastProvider.tsx`, `ConfirmModal.tsx` — Persistent responsive shell with 5-tab navigation (`POS`, `Inventory`, `Bills`, `Khata`, `Settings`), compact clickable Cloud Sync status pill (`Local Only` / `Cloud Synced ✓` / `Syncing...` / `Offline (Queued)`), Khata due-customer badge, Owner Unlocked / Staff Mode padlock button, conditional **"Install App"** button, subtle connectivity dot, and offline-only amber `PwaStatusBar` banner
- `src/components/CustomerKhataModal.tsx` — Phase 6C Customer Khata passbook modal with summary KPIs, quick `+ Receive Payment` form (`Full Due` / `₹100` / `₹500` / custom + Cash/UPI/Card + instant **"Send Receipt on WhatsApp"**), Owner-PIN-guarded `+ Add Manual Old Balance`, and chronological passbook history
- `src/components/OwnerAuthContext.tsx`, `OwnerPinModal.tsx` — Phase 6B in-memory Owner PIN session context with 15-minute idle auto-lock, scoped `requireOwnerAccess` gate, revenue-masking flag, and 4-digit touch keypad + keyboard PIN verification modal
- `src/components/HeldBillsModal.tsx` — Phase 6B Parked/Held Bills queue drawer/modal with customer & item preview, active-cart conflict resolution (*Hold Current & Resume* / *Replace Current*), and discard confirmation
- `src/components/ReturnRefundModal.tsx` — Phase 6B Returns & Refunds modal with Select All Remaining, per-item qty steppers, Restock checkboxes (auto-unchecking on Damaged/Expired), refund mode selector, live pro-rata total, and post-refund WhatsApp Refund Note confirmation
- `src/components/CustomerCheckInCard.tsx` — Mandatory `+91` 10-digit customer mobile check-in gate, Returning Customer badge + amber `Pending Khata` pill, Walk-in Guest option, and `ActiveCustomerBar`
- `src/components/BarcodeScannerPanel.tsx` — ZXing-WASM (`barcode-detector/ponyfill`) live 1D/2D camera scanner over direct uncropped `getUserMedia` + alternate-tick contrast boost + explicit `deviceId` camera picker + pure CSS laser overlay + **"Snap Frame"** & **"Scan Barcode Photo"** (`POST /api/read-barcode`) backup + 1.2s cooldown + Camera Conflict Guard
- `src/components/ScannedItemPopup.tsx` — Shopping-Mall Scanned Product & Price Popup with inline qty stepper, MRP savings badge, and 2.8-second auto-close progress bar
- `src/components/QuickProductSearch.tsx` — Manual barcode Enter lookup + instant product autocomplete
- `src/components/CartPanel.tsx` — Mall Cart panel with inline item discounts, flat/% bill discount, collapsible CGST/SGST table, savings callout, amber **"Hold Bill"** button with optional note prompt, and sticky mobile checkout bar
- `src/components/CheckoutModal.tsx` — UPI QR (`qrcode`), Cash Change/Shortfall + Quick Chips, Card confirmation, 4th **Khata / Udhaar** tab (with Walk-in Guest `+91` conversion, Full/Half/Custom Paid Now, Paid-Now mode, live 3-metric Khata summary), and duplicate-submit lock
- `src/components/ReceiptPreviewModal.tsx` — Thermal Receipt Preview (with Khata Paid-Now/Due/Pending breakdown, Return/Refund summary block, and history-mode Return trigger) + 80mm PDF Download + Print + Automated Bill Delivery Panel
- `src/components/StockInwardModal.tsx` — Phase 5.2 3-Step Guided Stock Inward Wizard (`1. Scan Barcode` → `2. Scan Front of Product` → `3. Check & Add`) sharing ONE continuous auto-started `getUserMedia` camera stream
- `src/components/CsvImportModal.tsx`, `SupplierBillImportModal.tsx` — Phase 4C Mall Back-Office Bulk CSV & AI Purchase Bill Importers
- `src/components/UnknownProductModal.tsx`, `ProductFormModal.tsx`, `TestBarcodesModal.tsx` — Unknown product AI resolver, Inventory editor, Printable barcode sheet
- `src/components/DocsExplorer.tsx`, `DocsSidebar.tsx`, `MarkdownRenderer.tsx`, `DocOutline.tsx` — Blueprint Docs viewer

### Pages (`src/pages/`)
- `src/pages/POSCounterPage.tsx` — Complete retail billing counter uniting Check-In Gate (with Pending Khata badge), Held Bills queue pill & modal, WASM Scanner, `ScannedItemPopup`, Unknown Product AI Resolver, Mall Cart (with Hold Bill), UPI/Cash/Card/Khata Checkout, and Automated Receipt Dispatch
- `src/pages/InventoryPage.tsx` — Full Inventory CRUD (PIN-protected Add/Edit/Delete/Stock `+/-` when enabled; unlocked Stock Inward GRN, Search, Filters, CSV Export, and Print Test Barcodes)
- `src/pages/BillsHistoryPage.tsx` — Bills History & Daily Sales Dashboard with Net Revenue KPI (`Refunds: -₹X.XX`), optional Staff Mode revenue masking (`₹ •••••`), `Khata / Udhaar` payment badge & filter, `Partial Return` / `Full Refund` status badges, PIN-guarded Return / Refund modal, View/PDF receipt modal, live 1-tap Resend Bill, and Sales CSV export
- `src/pages/KhataPage.tsx` — Phase 6C Dedicated Customer Khata / Udhaar Ledger with 4 KPI cards (respecting Staff Mode revenue masking), search, `Pending Due | All | Settled` tabs, formula-safe Khata CSV export, sorted due customer list with 1-tap `Receive Payment` / `WhatsApp Remind` / `Passbook`, and Owner-PIN-guarded `Add Old Balance` modal
- `src/pages/SettingsPage.tsx` — Shop Profile, GST toggle, Delivery Mode cards, Auto-Send toggle, live Test Webhook tester, **Owner PIN & Staff Mode** security card (enable/change/disable PIN + 4 scope toggles + Lock Now), and JSON Backup/Restore

---

## 3. Completed Phases Log

- [x] **Phase 0:** Documentation Blueprint (`/docs` 7 files), Target Directory Scaffolding, Metadata/HTML Sync, and Docs Explorer Preview UI
- [x] **Phase 1:** App Shell, TypeScript Models, `IStorageRepository` (`LocalStorageRepository` + JSON Backup/Restore), GS1 EAN-13 Utilities, 15 Seeded Indian Retail SKUs, Inventory CRUD + Printable Barcodes, Shop Settings
- [x] **Phase 2:** Web Audio `soundFeedback`, `useHardwareScanner` HID Listener, `+91` `CustomerCheckInCard` + Returning Customer Recognition, Multi-Mode `BarcodeScannerPanel`, `QuickProductSearch`, and `POSCounterPage`
- [x] **Phase 3:** Unified Express + Vite `server.ts`, `POST /api/extract-product` (`@google/genai` `gemini-3.5-flash-lite`), `imageUtils.ts` canvas compression, `openFoodFactsService.ts`, `UnknownProductModal`, and Inventory AI Auto-Fill
- [x] **Phase 4A:** Pure Indian GST-Inclusive Billing Engine (`billingEngine.ts`), Atomic Invoice Finalization Service (`invoiceService.ts`), and Upgraded Mall `CartPanel`
- [x] **Phase 4B:** `CheckoutModal` (Dynamic UPI QR, Cash Change/Shortfall, Card, Duplicate-Submit Guard), `pdfReceiptService.ts` (80mm Thermal PDF), `ReceiptPreviewModal`
- [x] **Phase 4C:** Mall Back-Office Stock-Inward — Bulk CSV Import/Export, Rapid GRN Scanner, and AI Supplier Bill Importer (`POST /api/extract-supplier-bill`)
- [x] **WASM 1D Scanner & Mall Popup Fix:** `barcode-detector/ponyfill` (ZXing-WASM) live 1D/2D scanner + `POST /api/read-barcode` Snap Frame fallback + `ScannedItemPopup`
- [x] **Phase 5 (Final):** Dual-Mode Automated Bill Delivery Engine (`billFormatter.ts`, `deliveryRouter.ts`, SSRF-hardened `POST /api/send-bill`), Settings Auto-Send Toggle & Test Webhook, Receipt Auto-Dispatch & Walk-in Guest Inline Mobile Capture, and `BillsHistoryPage` Daily Sales Dashboard + Sales CSV Export
- [x] **Phase 5.1 Upgrade:** Personalized Namaste Greeting & Thank-You Message (`formatBillForMessaging`, `formatShortGreetingCaption`), `generateInvoicePdfAsset()` (Blob + File + pure Base64), Server-Side Hosted PDF Receipt Endpoints (`POST /api/receipts`, `GET /api/receipts/:invoiceId/:token.pdf`), Webhook PDF Attachment Forwarding (`pdfUrl`/`pdfBase64`/`pdfFilename`), and **"Share PDF + Greeting"**
- [x] **Phase 5.2 Upgrade:** Redesigned `StockInwardModal` into a focused 3-Step Guided Stock Inward Wizard (`1. Scan Barcode` → `2. Scan Front of Product` → `3. Check & Add`) with one continuous auto-started shared camera stream
- [x] **Phase 6B (Real Shop Counter Pack):** Hold/Park Bill Queue (`HeldBillsModal`, Cart Hold button, active-cart conflict prompt), Pro-Rata Returns & Refunds with Auto-Restock (`returnService.ts`, `ReturnRefundModal`, Net Revenue KPI, WhatsApp Refund Note), and 4-Digit SHA-256 Owner PIN & Staff Mode (`pinAuthService.ts`, `OwnerAuthContext`, `OwnerPinModal`, Settings security controls, NavShell lock toggle, 15-minute idle auto-lock)
- [x] **Phase 6C (Customer Khata / Udhaar Ledger & Free WhatsApp Reminders):** Backward-compatible Khata schema & `mallscan_pos_v1_khata` storage + backup/restore, pure `khataService.ts` (credit/payment mutations, UPI-ready WhatsApp reminder & payment receipt links, IST KPIs, CSV export), 4th `Khata` tab in `CheckoutModal` (with inline Walk-in Guest `+91` conversion & split payment), `Paid Now`/`Added to Khata`/`Total Pending Khata` across thermal receipt, PDF (`Rs.`), and WhatsApp bill, `Pending Khata` badge in Check-In & Active Customer Bar, dedicated `KhataPage` (5-tab responsive nav) & `CustomerKhataModal` passbook
- [x] **Phase 6D (Installable Offline PWA & Resilient Offline Billing):** Valid `/manifest.json` + crisp `192x192`/`512x512`/maskable PNG icons, safe Network-First `/sw.js` (`mallscan-pos-shell-v1`) strictly bypassing `/api/*`, non-GET, HMR, and external APIs, `useOnlineStatus` + `usePwaInstall` hooks, offline-only amber `PwaStatusBar` in `NavShell`, instant offline short-circuit in `ReceiptPreviewModal` & `deliveryRouter.ts`, manual-entry offline fallbacks in `UnknownProductModal` & `StockInwardModal`, and **App Installation & Offline Status** card in `SettingsPage`
- [x] **Phase 6A (Final — ₹0 Firebase Spark Multi-Device Cloud Sync):** Modular `firebase` SDK (`firebaseConfig.ts`, `cloudSyncService.ts`), zero-config local-first boot (zero login wall, zero console errors when unconfigured), eval-free Firebase JS/JSON config snippet parser + 4-field validator, Email/Password & Google Sign-In (`CloudSyncContext`), Firestore `persistentLocalCache` multi-tab offline queueing, real-time `onSnapshot` listeners + `mallscan:sync-updated` cross-view refresh, chunked `writeBatch` (`<= 400` ops) Push/Pull actions, clickable `NavShell` sync status pill, and 3-state `CloudSyncSettingsCard` with copy-paste per-owner Firestore Security Rules

---

## 4. Key Architectural Decisions & Verified Features

1. **Exact Paisa-Safe GST-Inclusive Math:** `billingEngine.ts` extracts included GST (`taxable = netLine / (1 + rate/100)`, `gst = netLine - taxable`, `cgst = round(gst/2)`, `sgst = gst - cgst`) after allocating proportional bill-level discounts with exact remainder handling.
2. **Atomic Checkout & Duplicate-Submit Lock:** `CheckoutModal` guards payment confirmation with both a synchronous `useRef` lock and `isFinalizing` state, syncing stock deductions, sequential invoice numbers, returning-customer stats, Khata credit ledgers, and reactive `invoices`/`customers`/`khataTransactions` state immediately across all views.
3. **SSRF-Hardened Outbound Bill Webhook Proxy (`POST /api/send-bill`):** Strictly requires `https://`, rejects embedded credentials, blocks localhost/loopback/RFC1918/CGNAT/link-local/cloud-metadata IPv4/IPv6 ranges both lexically and after DNS resolution, disables redirects (`redirect: 'error'`), enforces a 6-second timeout, and never logs provider API keys.
4. **Resilient Dual-Mode Bill Delivery:** Supports zero-cost WhatsApp Instant (`wa.me/91...`), SMS Instant (`sms:+91...`), and Webhook API auto-send with single-fire StrictMode protection, automatic popup-block detection, instant 1-tap WhatsApp/SMS fallback links on failure, Copy Bill Text, conditional Web Share API, and inline `+91` mobile capture for Walk-in Guests.
5. **IST Daily Sales Dashboard, Pro-Rata Returns & Auto-Restock:** `BillsHistoryPage` computes Net Revenue (`Gross − Refunds`) and net UPI/Cash/Card splits on `Asia/Kolkata` calendar boundaries. `returnService.ts` allocates `invoice.grandTotal` proportionally across lines with exact remainder allocation so partial and sequential full returns never over-refund or drift by a paisa, auto-restocking saleable items while unchecking Damaged/Expired items by default.
6. **Zero-Plaintext Owner PIN & Staff Mode:** `pinAuthService.ts` hashes 4-digit PINs with Web Crypto `SHA-256` (`"mallscan-pos-v1-pin:"` salt) before saving to `localStorage`, and `sanitizeSettings()` rejects invalid hashes so corrupt state can never permanently lock out a shopkeeper. Unlock state stays strictly in memory with a 15-minute inactivity auto-lock while keeping POS Checkout, Hold/Resume Bill, and Stock Inward (GRN) friction-free.
7. **Zero-Cost Customer Khata / Udhaar Ledger:** `khataService.ts` maintains exact non-negative `Customer.creditBalance` alongside chronological `KhataTransaction` passbook entries (`mallscan_pos_v1_khata`), supports full or split-payment Khata checkouts with inline Walk-in Guest `+91` conversion, preserves existing balances across regular cash/UPI/card visits, respects Staff Mode revenue masking on Khata KPIs, gates manual old-balance additions behind Owner PIN, and generates free `wa.me/91...` reminder and payment-receipt links with the shop's UPI ID.
8. **Safe Installable Offline PWA:** `public/sw.js` caches the app shell and same-origin static/WASM assets under `mallscan-pos-shell-v1` (Network-First with Cache Fallback) while strictly bypassing `/api/*`, mutations, Vite dev internals, and external APIs. When offline, POS billing, WASM barcode scanning, Hold Bill, Khata, and local 80mm PDF downloads work seamlessly with zero hanging network calls, while AI label extraction and hosted PDF links gracefully pause and resume when connectivity returns.
9. **Zero-Cost Firebase Spark Multi-Device Cloud Sync (Built-in AI Studio Integration):** Local-first `LocalStorageRepository` guarantees `< 5ms` synchronous counter billing and zero forced login walls. `firebaseConfig.ts` connects directly to the built-in `firebase-applet-config.json` (passing its provisioned named `firestoreDatabaseId` to `initializeFirestore` / `getFirestore` with multi-tab `persistentLocalCache`) without requiring `VITE_FIREBASE_*` environment variables, while retaining optional manual config override in Settings. Once signed in via **Continue with Google** (or Email/Password), every local mutation mirrors cleanly to `shops/{uid}/*` protected by deployed `firestore.rules` (`request.auth != null && request.auth.uid == userId`), real-time `onSnapshot` listeners merge remote changes silently without echo loops, and chunked `writeBatch` (`<= 400` ops) Push/Pull enables seamless second-device onboarding.

---

## 5. Status

**All Phases Complete (0–6D + 6A Built-in Firebase Integration) — MallScan POS v2.0 Production Complete.** Zero-cost stack (Offline PWA + Local-First POS + WASM Barcode Scanner + Free WhatsApp/SMS/PDF Delivery + Customer Khata + Hold Bills/Returns/Owner PIN + Built-In Firebase Firestore & Google Sign-In Cloud Sync) is unit-tested, compiled, linted, and browser-verified.
