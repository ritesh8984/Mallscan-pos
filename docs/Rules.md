# MallScan POS — Engineering Rules & Guardrails

**Document Version:** 1.0 (Phase 0 Blueprint)  
**Enforcement:** Mandatory across Phases 1–5 and all subsequent maintenance iterations.

---

## 1. Approved & Prohibited Libraries

### Approved Dependencies
| Package | Layer | Purpose |
| :--- | :--- | :--- |
| `react` / `react-dom` | Frontend | UI component runtime |
| `tailwindcss` (`@tailwindcss/vite`) | Frontend | Utility styling (`@import "tailwindcss";`) |
| `lucide-react` | Frontend | All UI icons (no raw inline SVGs except generated barcodes/QR codes) |
| `html5-qrcode` | Frontend | Live camera barcode scanning (EAN-13, EAN-8, UPC-A, Code-128) |
| `jspdf` | Frontend | Downloadable itemized PDF bill generation |
| `qrcode` | Frontend | Dynamic `upi://pay` QR code generation (or lightweight SVG QR encoder) |
| `@google/genai` | Server Only | Gemini Vision product-label extraction inside `server/` |
| `express` / `tsx` / `dotenv` | Server Only | Unified Express + Vite dev/prod server on port `3000` |

### Prohibited Libraries & Anti-Patterns
- **NO heavy UI component frameworks:** Never install Material UI (`@mui/*`), Chakra UI, Ant Design, or Bootstrap.
- **NO deprecated barcode libraries:** Never install `quagga` or `quagga2`.
- **NO client-side AI SDK imports:** Never import `@google/genai` inside `src/`.

---

## 2. AI Model & Security Boundaries

1. **Zero Secrets in Client Bundle:** `GEMINI_API_KEY`, webhook auth tokens, and messaging provider credentials MUST live strictly inside server-side `process.env` (`server/`). Never reference secret keys in `src/` or expose them via `VITE_*` variables.
2. **Gemini Model Policy:** Use `gemini-3.5-flash-lite` (or `gemini-4-hydrogen` if deeper reasoning is explicitly required) with structured JSON schema output (`responseMimeType: 'application/json'`, `responseSchema`) for product label extraction. Never regress to deprecated `gemini-2.5-flash` or alter working model identifiers without explicit instruction.
3. **Safe Rendering & Input Validation:** Validate all API payloads (image size limits, HTTPS-only SSRF-checked webhook URLs, strict `+91` phone regex `^[6-9]\d{9}$`). Never use raw HTML injection (`dangerouslySetInnerHTML`) for user-supplied strings or markdown rendering.

---

## 3. Non-Destructive Iteration Rule

- **Strictly Phase-Scoped:** Build ONLY the deliverables specified in the active phase prompt. Never jump ahead to future phases.
- **Zero Regressions:** When implementing Phase `N`, NEVER delete, stub out, simplify, or break completed functionality, data schemas, or unit tests from Phases `1` through `N-1`.
- **Modular Architecture:** Never cram the app into a single `App.tsx`. Maintain clear boundaries across `src/pages/`, `src/components/`, `src/services/`, `src/types/`, `src/data/`, and `server/`.

---

## 4. Code Quality & Reliability Standards

1. **Strict TypeScript:** Define explicit interfaces and union types in `src/types/`. Never use `any` (use `unknown` with explicit type guards when parsing external/JSON data).
2. **Pure Business Logic Separation:** Keep tax/GST calculations, cart math, barcode parsing, Indian mobile validation, receipt formatting, and `StorageRepository` strictly inside `src/services/` — decoupled from React components and verified via `node:test` unit tests.
3. **Storage Abstraction:** Every persistence read/write must go through `StorageRepository` (`localStorage` + JSON Backup/Restore) so Firebase Firestore can swap in cleanly later without rewriting UI views.
4. **Resilient Async Error Handling:** Wrap every async operation (camera initialization, OpenFoodFacts fetch, `/api/extract-product`, `/api/send-bill`, `localStorage` access, PDF generation) in `try/catch` with user-friendly toast messages and actionable fallbacks.
5. **Counter Safety Locks:**
   - Enforce a **1.2-second scan cooldown** (`1200ms`) per barcode to stop accidental double-scans.
   - Lock the **Checkout** button while generating/saving an invoice to prevent duplicate bills.
   - Never leave dead or placeholder buttons in the UI.
6. **Indian Retail Formatting:** Always render money in `₹` (`font-mono tabular-nums`), enforce 44px+ touch targets on mobile controls, and avoid browser `window.alert` / `window.confirm` (use accessible in-app modals/toasts).

---

## 5. Mandatory Memory Update Rule

At the completion of **EVERY** coding phase (Phase 1 through Phase 5 and any subsequent iteration), you MUST update `docs/Memory.md` before ending the turn with:
- Updated Project Status banner
- Newly created or modified files in the File Map
- Verified features & checked-off Phase log
- Key architectural decisions, unit test status, and any known edge cases
