# MallScan POS — Implementation Phases Roadmap

**Document Version:** 1.0 (Phase 0 Blueprint)  
**Execution Rule:** Build strictly one phase at a time in sequence. Complete every item in a phase's Definition of Done and update `docs/Memory.md` before advancing.

---

## Phase 1: App Shell, Data Layer, Seeded Inventory & Shop Settings

**Goal:** Establish the responsive Modern Retail Counter application shell, strict TypeScript models, `StorageRepository`, 15 Indian retail SKUs with printable test barcodes, full Inventory CRUD, and Shop Settings with JSON Backup/Restore.

**Dependencies:** Phase 0 Blueprint (`/docs`).

**Key Deliverables:**
- `src/types/pos.ts`: Complete interfaces for `ShopSettings`, `Product`, `Customer`, `CartItem`, `Invoice`, and `StorageBackupPayload`.
- `src/services/storageRepository.ts`: `StorageRepository` interface + `LocalStorageRepository` implementation (auto-seeding on first run, safe `try/catch` JSON parsing, Backup Export & validated Import Restore).
- `src/services/validators.ts`: Pure validation helpers for Indian `+91` mobile numbers (`^[6-9]\d{9}$`), barcode formats, GSTIN, UPI VPA, and non-negative prices, plus `node:test` unit tests.
- `src/data/seedProducts.ts`: 15 realistic Indian retail SKUs with valid EAN-13 barcodes, realistic INR MRPs, GST slabs (`0%`, `5%`, `12%`, `18%`), and stock counts.
- `src/components/layout/`: Persistent top navigation (`POS Counter`, `Inventory`, `Bills History`, `Settings`), Toast notification provider, and optional 4-digit Settings PIN lock modal.
- `src/pages/InventoryPage.tsx`: Searchable, filterable (`All` / `Low Stock` / `Out of Stock`) inventory manager with Add/Edit/Delete modal and a **Printable Test Barcodes Sheet** (clean SVG EAN-13 barcodes).
- `src/pages/SettingsPage.tsx`: Shop profile, GST-enabled toggle, UPI ID, delivery mode configuration, optional 4-digit PIN, and 1-click JSON Export/Import Backup.

**Definition of Done:**
- [ ] App shell navigates cleanly between all 4 views with desktop & mobile responsiveness.
- [ ] 15 Indian retail SKUs seed automatically and persist across page reloads via `StorageRepository`.
- [ ] Inventory Add, Edit, Delete, Search, Stock Filter, and Printable Test Barcodes Sheet work end-to-end.
- [ ] Settings persist and JSON Export/Import restores full store state cleanly.
- [ ] Pure validator and storage unit tests pass; `compile_applet` and `lint_applet` pass with zero errors; `docs/Memory.md` updated.

---

## Phase 2: Customer Mobile Gate & Multi-Mode Barcode Scanner

**Goal:** Enable rapid customer check-in locked to the session and super-fast multi-mode barcode scanning (Camera + USB/Bluetooth HID Keyboard Wedge + Manual Quick Search).

**Dependencies:** Phase 1 (`StorageRepository`, Inventory SKUs, App Shell).

**Key Deliverables:**
- `src/components/pos/CustomerMobileGate.tsx`: Mandatory 10-digit Indian mobile entry (`+91` prefix, `^[6-9]\d{9}$`), optional customer name, returning-customer visit badge lookup, and locked active-customer indicator in the POS header with safe `Change Customer` flow.
- `src/components/pos/CameraScanner.tsx`: Live `html5-qrcode` camera scanner supporting EAN-13, EAN-8, UPC-A, and Code-128, front/rear camera switching, 1.2-second per-barcode cooldown debounce, visual emerald scan-success flash, Web Audio API confirmation beep, and graceful fallback banner if camera permission is denied.
- `src/services/barcodeListener.ts`: Global USB/Bluetooth HID keyboard-wedge scanner hook/service capturing rapid scanner input + `Enter` without hijacking active text inputs.
- `src/components/pos/ManualQuickSearch.tsx`: Instant search bar matching barcode digits, product name, or brand with 1-tap add and keyboard `/` shortcut.
- Wire scanned barcodes to Tier-1 local inventory lookup (`< 50ms`), passing found items into session state and flagging unknown barcodes cleanly (ready for Phase 3 modal).

**Definition of Done:**
- [ ] Cashier must lock a valid 10-digit `+91` mobile number before scanning/billing begins.
- [ ] Returning customers display their name and prior visit count automatically.
- [ ] Live camera scanner starts/stops cleanly, switches cameras, enforces 1.2s cooldown, and plays a confirmation beep on hit.
- [ ] Hardware keyboard-wedge scan events and Manual Quick Search resolve local SKUs in `< 50ms`.
- [ ] Camera-denied fallback works smoothly with clear user guidance; `docs/Memory.md` updated.

---

## Phase 3: Unknown Barcode Fallback & Gemini Vision "Snap-to-Add"

**Goal:** Turn uncataloged barcode scans into a 5-second AI-assisted onboarding flow that permanently enriches the shop's inventory.

**Dependencies:** Phase 2 (Scanner pipeline emitting unknown barcode events), Express server setup (`server.ts`).

**Key Deliverables:**
- `server.ts` & `server/routes/extractProduct.ts` & `server/services/geminiVision.ts`: Express server running on port `3000` with Vite middleware in dev and server-side `@google/genai` (`gemini-3.5-flash-lite`) structured JSON label extraction (`name`, `brand`, `packSize`, `mrp`, `category`, `gstRate`, `confidence`).
- `src/services/openFoodFacts.ts`: Tier-2 OpenFoodFacts API client with timeout and safe parsing.
- `src/components/inventory/UnknownBarcodeModal.tsx`: Opens automatically on catalog miss, runs Tier-2 OpenFoodFacts lookup, offers **Snap Label Photo** (camera capture or image upload compressed client-side) calling `POST /api/extract-product`, pre-fills editable fields for 1-tap MRP confirmation, saves permanently to `StorageRepository`, and immediately adds 1 unit to the active cart.

**Definition of Done:**
- [ ] Scanning an unknown barcode opens the Unknown Barcode Modal pre-populated with the scanned code.
- [ ] OpenFoodFacts lookup gracefully pre-fills metadata when found and fails silently/cleanly when offline or absent.
- [ ] Server-side `/api/extract-product` calls Gemini Vision (`gemini-3.5-flash-lite`) with zero API keys in `src/` and returns structured JSON.
- [ ] Confirming details saves the new SKU permanently to Inventory and immediately adds it to the active cart.
- [ ] Blurry/offline error states keep manual entry completely functional; `docs/Memory.md` updated.

---

## Phase 4: Live Mall Cart, GST Math, UPI QR Checkout & PDF Receipt

**Goal:** Deliver the complete shopping-mall checkout experience with real-time totals, configurable GST, dynamic UPI QR payment, sequential invoicing, stock deduction, and printable/PDF receipts.

**Dependencies:** Phases 1–3 (Locked customer, scanned/onboarded products, `StorageRepository`).

**Key Deliverables:**
- `src/services/billingMath.ts` (+ `billingMath.test.ts`): Pure unit-tested billing engine handling duplicate auto-increment, per-item discounts, bill-level discount, GST slab math (`0%`, `5%`, `12%`, `18%` with CGST/SGST split), `gstEnabled` toggle, round-off, and INR formatting.
- `src/components/pos/CartPanel.tsx`: Live cart list with qty `- / +`, line removal, item discount editor, non-blocking low/zero stock warning badges, bill discount input, itemized GST summary, and responsive mobile sticky checkout bar.
- `src/components/pos/CheckoutModal.tsx`: Payment mode selector (`UPI` | `Cash` | `Card`), live `qrcode` rendering of `upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...` when UPI is chosen, and checkout lock button (`isCheckingOut`) preventing duplicate invoices.
- `src/services/receiptFormatter.ts`: Generates sequential invoice IDs (`INV-YYYY-NNNN`), formats thermal text receipts, and builds downloadable PDFs via `jspdf`.
- `src/components/pos/ReceiptModal.tsx`: Displays monospace thermal preview, print trigger (`@media print`), and PDF download, while deducting stock and updating customer visit stats in `StorageRepository`.

**Definition of Done:**
- [ ] Scanning a duplicate barcode increments quantity instead of duplicating rows.
- [ ] GST ON vs. GST OFF and 0%/5%/12%/18% slab math pass comprehensive `node:test` unit tests.
- [ ] Selecting UPI generates a valid, scannable `upi://pay` QR code matching the exact grand total.
- [ ] Checkout button locks during bill generation, deducts inventory stock, persists the sequential invoice, and renders Print + PDF receipt options.
- [ ] All prior phases remain intact; `docs/Memory.md` updated.

---

## Phase 5: Automated Bill Delivery Engine, Bills History & Daily Summary

**Goal:** Automatically dispatch every generated bill to the customer's initially locked `+91` mobile number (Instant Mode & Webhook Auto-Send Mode with resilient fallback) and deliver full Bills History + Daily Sales analytics.

**Dependencies:** Phase 4 (Invoice creation & Receipt Modal), Express server (`server.ts`).

**Key Deliverables:**
- `server/routes/sendBill.ts`: Server-side `POST /api/send-bill` webhook proxy with HTTPS-only SSRF validation, 8-second `AbortController` timeout, and clean fallback error signaling.
- `src/services/deliveryRouter.ts` (+ unit tests): Routes completed invoices to either **Instant Mode** (pre-formatted `https://wa.me/91<mobile>?text=...` or `sms:+91<mobile>?body=...` with popup-blocker detection & direct fallback anchor) or **Webhook Auto-Send Mode** (calls `/api/send-bill` and automatically falls back to Instant Mode if unconfigured, offline, or failed), updating `deliveryStatus` on the stored invoice.
- Integrate automatic bill dispatch into the Phase 4 checkout completion flow inside `ReceiptModal.tsx` with clear delivery status feedback and 1-tap **Open WhatsApp / Send SMS** fallback button.
- `src/pages/BillsHistoryPage.tsx`: 4-card Daily Sales Summary strip (Today's Revenue `₹`, Bills Count, Avg. Bill Value, Payment Mix), search by customer mobile or invoice number, payment filter, expandable itemized detail view, PDF re-download, and 1-tap **Resend Bill** to the bill's customer number.

**Definition of Done:**
- [ ] Completing checkout automatically triggers bill delivery to the customer's locked `+91` mobile number according to Settings (`INSTANT_WHATSAPP`, `INSTANT_SMS`, or `WEBHOOK_API`).
- [ ] Popup-blocker fallback link and Webhook-to-Instant automatic fallback both work cleanly with clear toast & receipt-modal status feedback.
- [ ] Bills History accurately computes Daily Sales Summary cards, searches by mobile/invoice ID, re-downloads PDFs, and supports 1-tap **Resend Bill**.
- [ ] Full end-to-end journey (Mobile Gate -> Scan -> AI Fallback -> Cart -> Checkout -> Auto Delivery -> History -> New Customer) passes browser verification cleanly; `docs/Memory.md` updated.
