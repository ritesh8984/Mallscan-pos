# MallScan POS — UI/UX Design Specification

**Document Version:** 1.0 (Phase 0 Blueprint)  
**Visual Direction:** Modern Retail Counter — Crisp, high-contrast, glare-resistant light workspace built for speed in bright Indian shop lighting.

---

## 1. Design Principles

1. **Speed Over Ornamentation:** Every pixel on the POS Counter serves scanning, cart verification, or checkout. Zero marketing fluff, zero noisy gradients, zero decorative pulsing dots.
2. **Instant Visual Hierarchy:** The active customer mobile number, scanned item confirmation, and payable Grand Total (`₹`) are immediately legible from arm's length.
3. **Touch-First Reliability:** All interactive controls (qty `+/-`, scan trigger, payment selector, Checkout, Send Bill) enforce a minimum `44px × 44px` touch target for thumb-friendly mobile and tablet billing.
4. **Accessible Semantic Pairing:** Statuses never rely on color alone — every color token pairs with an explicit text label or `lucide-react` icon (WCAG AA `>= 4.5:1` contrast).

---

## 2. Color Palette

| Token Role | Hex | Tailwind Class | Usage |
| :--- | :--- | :--- | :--- |
| **App Canvas (60%)** | `#F8FAFC` | `bg-slate-50` | Main workspace background |
| **Elevated Surface (30%)** | `#FFFFFF` | `bg-white` | POS cards, cart rows, modals, receipt sheet (`border-slate-200`) |
| **Primary Ink** | `#0F172A` | `text-slate-900` | Headings, product titles, primary figures |
| **Secondary Ink** | `#475569` | `text-slate-600` | Labels, metadata, helper copy |
| **Primary / AI Accent** | `#4F46E5` | `bg-indigo-600` / `text-indigo-600` | Active navigation, primary actions, AI Snap-to-Add triggers |
| **Scan / Pay / Send Success** | `#059669` | `bg-emerald-600` / `text-emerald-600` | Scan confirmation, Complete Checkout, Send WhatsApp/SMS Bill |
| **Low-Stock Warning** | `#D97706` | `bg-amber-600` / `text-amber-700` | Low stock alerts (`stockQty <= threshold`), fallback notices |
| **Error / Delete** | `#E11D48` | `bg-rose-600` / `text-rose-600` | Validation errors, out-of-stock alert, delete confirmation |

---

## 3. Typography & Spacing Scale

- **UI Font Family:** `Plus Jakarta Sans`, `Inter`, system-ui sans-serif (`-apple-system`, `Segoe UI`, sans-serif) for clean counter scannability.
- **Numeric & Monospace Family:** `JetBrains Mono`, ui-monospace (`font-mono tabular-nums`) strictly applied to:
  - All currency figures (`₹485.00`, MRP, discounts, GST breakdown, grand total)
  - All barcodes (`8901058851427`) and invoice numbers (`INV-2026-0042`)
  - Customer mobile numbers (`+91 98765 43210`)
  - Quantities and thermal receipt preview columns
- **Type Scale:**
  - Page Title: `20px–24px`, SemiBold (`font-semibold tracking-tight`)
  - Section Heading: `16px`, SemiBold
  - Primary Body & Cart Item Name: `14px–15px`, Medium/Regular
  - Grand Total Figure: `24px–28px`, Bold `font-mono tabular-nums`
  - Metadata / Sub-labels: `12px–13px`, Slate-500 (`text-slate-500`)
- **Spacing Discipline:** Single-elevation flat cards with `1px solid #E2E8F0` hairline borders (no nested cards-within-cards); consistent `16px`–`24px` container padding (`p-4` / `p-6`).

---

## 4. Navigation & Core Screens

### Top Navigation Bar (Persistent Shell)
- **Left:** MallScan POS brand wordmark (with subtle `ScanBarcode` icon).
- **Center:** 4 clean, single-line navigation tabs (`whitespace-nowrap shrink-0`):
  1. `POS Counter`
  2. `Inventory`
  3. `Bills History`
  4. `Settings`
- **Right (POS Context):** Persistent **Active Customer** indicator showing the locked `+91 XXXXX XXXXX` number and a compact `Change` action button when a billing session is active.

### Screen 1: POS Counter (Primary Workspace)
- **Desktop / Tablet (`>= 1024px`):** Clean 2-column split (`grid-cols-12`, 7 columns left / 5 columns right):
  - **Left Column:** Customer Check-In Bar (locked mobile + returning badge) -> Live Barcode Scanner panel (Camera viewport + Start/Stop + Front/Rear switch + Hardware HID ready note) -> Manual Barcode/Name Quick Search bar with instant dropdown results.
  - **Right Column:** Live Mall Cart (itemized list with qty `- / +`, price, discount, stock badge) -> Bill Summary (Subtotal, Discount, GST breakdown, Grand Total) -> Payment Mode selector (`UPI` | `Cash` | `Card`) -> Full-width Emerald **Generate Bill & Send (`₹...`)** CTA.
- **Mobile (`< 1024px`):** Single-column stacked layout:
  - Compact Customer Bar at top -> Collapsible Scanner / Quick Search -> Cart list -> Sticky bottom Checkout bar (kept compact, `<= 15%` of mobile viewport height) showing item count, Grand Total, and **Checkout** button.

### Screen 2: Inventory
- Top toolbar: Search input, Stock Filter tabs (`All` | `Low Stock` | `Out of Stock`), **Print Test Barcodes** button, and **Add Product** primary button.
- High-density data table (desktop) / stacked item list (mobile) with right-aligned `font-mono tabular-nums` MRP, Selling Price, GST%, and Stock Qty, plus Edit/Delete actions.

### Screen 3: Bills History
- Top row: 4-column Daily Sales Summary metrics strip (Today's Revenue `₹`, Bills Issued, Avg. Bill Value, UPI vs. Cash/Card split).
- Search bar (by `+91` mobile number or `INV-...` ID) + filter by payment mode.
- Invoice table/list with delivery status label, View Receipt button, Download PDF button, and 1-tap **Resend Bill** button.

### Screen 4: Settings
- Structured single-column form sections separated by hairline dividers:
  1. **Shop Profile & Tax:** Shop Name, Address, Phone, GSTIN, GST-Enabled toggle, UPI ID, Invoice Prefix, Receipt Footer.
  2. **Automated Bill Delivery:** Segmented Delivery Mode selector (`Instant WhatsApp` | `Instant SMS` | `Webhook API`) + Webhook URL input & Test Connection button.
  3. **Security & Data Backup:** Optional 4-digit Settings PIN toggle + JSON Backup Export & Import Restore controls.

---

## 5. Component State Matrix

| State | Visual & Behavioral Specification |
| :--- | :--- |
| **Empty Cart** | Centered subtle `ShoppingCart` icon, crisp helper message (*"Scan a barcode or search below to add items"*), disabled Checkout CTA. |
| **Customer Gate Locked (Pre-Billing)** | Focused high-contrast card prompting for 10-digit `+91` mobile number with instant numeric validation, Enter-to-start, and clear inline error if invalid (`"Enter a valid 10-digit Indian mobile number starting with 6–9"`). |
| **Camera Scanning Active** | Crisp `16:9` or `4:3` viewfinder frame with corner scan reticle guides, clear `Stop Camera` and `Switch Camera` controls, and quiet `1.2s cooldown active` feedback on scan. |
| **Scan Success Flash** | Brief (`250ms`) emerald border highlight on the scanner frame + newly added/incremented cart row highlight + subtle Web Audio confirmation beep. |
| **Loading / AI Extracting** | Indeterminate spinner with explicit status copy (*"Reading product label with Gemini Vision..."*) and disabled submit button to prevent double requests. |
| **Toast Notifications** | Non-blocking top-right (desktop) / top-center (mobile) dismissible toast bar with semantic icon (Emerald success, Amber warning, Rose error); auto-dismisses after 3.5s. |
| **Receipt & Delivery Modal** | Centered modal (`max-w-md`) displaying formatted monospace thermal receipt, dynamic UPI QR code (if UPI), Delivery Status banner, **Open WhatsApp / Send SMS** fallback CTA, **Download PDF**, **Print**, and **Start Next Customer** primary button. |

---

## 6. Accessibility & Keyboard Shortcuts

- Native semantic HTML (`<header>`, `<nav>`, `<main>`, `<button>`, `<label>`, `<dialog>` / ARIA modal focus trap).
- Every icon-only button (`+`, `-`, Delete, Close, Switch Camera) includes a specific `aria-label` (e.g., `Increase quantity for Amul Butter 100g`).
- Visible `focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2` focus rings across all interactive elements.
- Counter keyboard shortcuts (when not typing in a modal): `/` focuses Manual Quick Search; `Escape` closes active modal.
