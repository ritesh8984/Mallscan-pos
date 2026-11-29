# MallScan POS — Product Requirements Document (PRD)

**Product Name:** MallScan POS  
**Document Version:** 1.0 (Phase 0 Blueprint)  
**Target Market:** Indian Retail Counters (Kirana Stores, Supermarkets, Pharmacies, Provision & General Stores)  
**Currency & Locale:** Indian Rupee (`₹` / INR), `+91` Mobile Numbers, Indian GST Slabs

---

## 1. Problem Statement

Small and mid-sized retail shops across India still rely on manual calculators, handwritten paper slips, or slow, expensive desktop billing software tied to proprietary hardware. At peak hours, queues build up because staff must remember prices or manually type product names, while customers rarely receive itemized digital bills on their phones.

**MallScan POS** brings shopping-mall-speed barcode billing and automated paperless receipt delivery to any existing smartphone, tablet, or shop laptop — requiring zero upfront hardware investment while still supporting plug-and-play USB/Bluetooth barcode scanners.

---

## 2. Target Users

| Persona | Setting | Device | Core Needs |
| :--- | :--- | :--- | :--- |
| **Kirana / General Store Owner** | Neighborhood grocery shop (50–2,000 SKUs) | Android phone, tablet, or counter laptop | Fast barcode scan, quick MRP entry for new stock, optional GST-off mode, instant WhatsApp bill |
| **Supermarket / Mini-Mart Cashier** | High-footfall checkout lane | Counter laptop + USB/Bluetooth HID barcode scanner | Sub-second keyboard-wedge scanning, zero double-scans, UPI QR checkout, thermal/PDF print |
| **Pharmacy / Retail Counter Staff** | Medical, cosmetics, or stationery counter | Tablet or desktop browser | Accurate itemization, stock warnings, quick customer bill lookup & 1-tap resend |

---

## 3. Core Goals & MVP Scope

1. **Mandatory Customer Mobile Check-In:**  
   Before scanning begins, the cashier enters and locks the customer's 10-digit Indian mobile number (`+91` prefix, strictly validated `^[6-9]\d{9}$`). Returning customers are recognized automatically with a visit badge so billing starts in seconds and the target delivery number is locked for the entire session.

2. **Multi-Mode Barcode Scanning:**  
   - **Live Device Camera:** Browser-based scanning powered by `html5-qrcode` (EAN-13, EAN-8, UPC-A, Code-128) with front/rear camera toggle, visual scan flash, Web Audio beep feedback, and a strict 1.2-second scan cooldown to prevent accidental double-billing.
   - **USB / Bluetooth HID Scanner:** Global keyboard-wedge listener that detects rapid hardware scanner keystrokes + `Enter` without requiring manual cursor focus.
   - **Manual Quick Search:** Instant barcode or product-name lookup bar for damaged/missing labels.

3. **3-Tier Product Lookup & AI Snap-to-Add:**  
   - **Tier 1 — Local Shop Inventory:** Instant (`< 50ms`) lookup against the shop's catalog in `StorageRepository`.
   - **Tier 2 — OpenFoodFacts Metadata Check:** On an unknown barcode, queries OpenFoodFacts to pre-fill packaged product name, brand, and pack size when available.
   - **Tier 3 — Server-Side Gemini Vision "Snap-to-Add":** Cashier snaps a quick photo of the product label/MRP; the server calls Gemini Vision (`gemini-3.5-flash-lite`) with structured JSON output to extract **Product Name**, **Brand**, **Pack Size**, and **MRP (`₹`)**. The cashier confirms in 1 tap, permanently saving the SKU to local inventory and immediately adding it to the live cart.

4. **Shopping-Mall Live Cart & Indian Retail Checkout:**  
   - Auto-increments quantity when the same barcode is scanned again.
   - Supports per-item and bill-level discounts, quantity `+/-` controls, and line removal.
   - Configurable GST slabs (`0%`, `5%`, `12%`, `18%`) with a shop-level **GST-Off toggle** for non-GST / composition-scheme kirana stores.
   - Checkout supports **UPI** (with dynamic `upi://pay` QR code auto-populated with the exact grand total), **Cash**, and **Card**.

5. **Sequential Invoicing, Stock Deduction & Receipts:**  
   - Generates sequential, human-readable invoice IDs (e.g., `INV-2026-0001`).
   - Automatically deducts sold quantities from inventory (flagging low/zero stock without blocking a counter override).
   - Produces a clean thermal-style preview, browser print layout, and downloadable PDF receipt (`jspdf`).

6. **Dual-Mode Automated Bill Delivery (to Locked Customer Mobile):**  
   - **Instant Mode (Default, Zero-Cost):** Formats a crisp itemized receipt and auto-triggers WhatsApp (`https://wa.me/91<mobile>?text=...`) or SMS (`sms:+91<mobile>?body=...`) pre-addressed to the locked customer number, paired with PDF download/share and a popup-blocker fallback button.
   - **Webhook Auto-Send Mode (0-Tap Production):** Fires a server-side `POST /api/send-bill` request to a user-configured messaging API endpoint (WhatsApp Cloud API, MSG91, Fast2SMS, or Twilio). If the webhook is unconfigured, offline, or returns an error, the app automatically falls back to Instant Mode with clear feedback.

---

## 4. User Stories

- **US-01 (Fast Session Start):** As a cashier, I want to enter a customer's 10-digit mobile number once at the start of billing so their bill is sent automatically at checkout without re-typing.
- **US-02 (Hands-Free Scanning):** As a cashier, I want to scan items using either my phone camera or a USB barcode scanner and hear a confirmation beep so I can bill at supermarket speed.
- **US-03 (Zero-Friction New Item Onboarding):** As a shop owner, when an uncataloged barcode is scanned, I want to snap a photo of the packet so AI extracts its name, brand, weight, and MRP and saves it permanently for future customers.
- **US-04 (Flexible Indian Tax & Payment):** As a small kirana owner, I want to toggle GST off or assign 0%/5%/12%/18% slabs per product and display an instant UPI payment QR code for the exact bill amount.
- **US-05 (Automated Digital Receipt):** As a customer, I want my itemized receipt delivered immediately to my WhatsApp or SMS after payment, and as a cashier I want to resend any past bill from History in one tap.

---

## 5. Success Metrics

| Metric | Target | Measurement Method |
| :--- | :--- | :--- |
| **Local Barcode Lookup Speed** | `< 50 ms` | Time from decoded barcode string to cart row insertion |
| **5-Item Billing Cycle Time** | `< 15 seconds` | Mobile entry -> 5 scans -> UPI/Cash checkout -> bill dispatch |
| **AI Snap-to-Add Accuracy** | `>= 85%` field match | Name, pack size, and MRP accurately pre-filled from clear label photo |
| **Accidental Double-Scan Rate** | `0%` within 1.2s | Enforced 1.2-second per-barcode cooldown timer |
| **Bill Delivery Resilience** | `100%` completion path | Automatic fallback from Webhook Mode to Instant WhatsApp/SMS Mode |

---

## 6. Assumptions & Risks

### Assumptions
- Shop counters operate in modern mobile/desktop browsers (Chrome, Safari, Edge) with camera access over HTTPS or `localhost`.
- Local-first persistence (`localStorage` via `StorageRepository`) with JSON Backup/Restore is sufficient for MVP before cloud multi-device sync (Firebase Firestore) is introduced in a post-MVP phase.
- Internet connectivity is available for Gemini Vision AI extraction, OpenFoodFacts lookup, and webhook dispatch, while core barcode billing against local inventory works offline.

### Risks & Mitigations
- **Browser Popup Blockers:** Auto-opening `wa.me` after async checkout can be blocked by Safari/Chrome. *Mitigation:* Always show an explicit, prominent high-contrast **"Open WhatsApp / Send SMS"** fallback action inside the Receipt Modal.
- **Poor Counter Lighting / Blurry Label Photos:** Camera barcode or Gemini Vision accuracy can degrade in dim light. *Mitigation:* Always offer instant manual barcode/name search and editable fields before saving any AI-extracted SKU.
- **Browser Storage Clearing:** Clearing browser data wipes `localStorage`. *Mitigation:* Ship 1-click JSON Export & Import Backup/Restore in Settings from Phase 1.

---

## 7. Out-of-Scope (MVP)

To keep MallScan POS ultra-fast and focused on counter billing, the following are explicitly excluded from MVP:
- Multi-branch ERP, warehouse transfers, and supplier purchase-order workflows.
- Double-entry accounting ledgers, Tally export, and GSTR-1/GSTR-3B tax filing automation.
- Multi-user RBAC / staff shift payroll and cloud multi-device sync (prepared architecturally via `StorageRepository` for future Firestore migration).
- Integrated card swipe terminal (EDC) hardware SDKs (Card is recorded as a payment mode only).

---

## 8. MVP Acceptance Criteria

- [ ] Cashier cannot start billing without locking a valid 10-digit Indian mobile number (`^[6-9]\d{9}$`).
- [ ] All 15 seeded Indian retail SKUs scan and resolve in `< 50ms` via camera, keyboard-wedge scanner, or manual search.
- [ ] Scanning an unknown barcode triggers OpenFoodFacts lookup and the server-side Gemini Vision Snap-to-Add workflow without exposing API keys in client code.
- [ ] Cart accurately calculates item subtotals, discounts, optional GST (0%, 5%, 12%, 18%), and grand total in `₹`.
- [ ] Checkout locks against duplicate clicks, deducts stock, creates a sequential invoice, renders a scannable `upi://pay` QR code when UPI is selected, and generates a downloadable PDF receipt.
- [ ] Bill delivery automatically dispatches to the customer's locked `+91` mobile number via Webhook API or Instant WhatsApp/SMS fallback, and past bills can be searched and resent in 1 tap.
