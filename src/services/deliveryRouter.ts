import type {
  CartSummary,
  DeliveryDispatchResult,
  DeliveryMode,
  Invoice,
  SendBillApiResponse,
  ShopSettings,
} from '../types/pos';
import type { IStorageRepository } from './storageRepo';
import { isValidIndianMobile, normalizeIndianMobile } from './barcodeUtils';
import {
  formatBillForMessaging,
  reconstructCartSummaryFromInvoice,
} from './billFormatter';
import {
  generateInvoicePdfAsset,
  type InvoicePdfAsset,
} from './pdfReceiptService';

export interface DispatchOptions {
  /** Override delivery mode (e.g. instant WhatsApp/SMS fallback after webhook error) */
  forceMode?: DeliveryMode;
  /** Optional precomputed CartSummary to avoid recomputation */
  summary?: CartSummary;
  /** Optional pre-uploaded hosted PDF URL */
  pdfUrl?: string;
  /** Optional pre-generated PDF asset */
  pdfAsset?: InvoicePdfAsset;
  /** Whether to automatically upload PDF to POST /api/receipts before dispatch (default true) */
  autoUploadPdf?: boolean;
  /** Optional origin override for constructing absolute hosted PDF URLs in tests */
  origin?: string;
  /** Optional window opener injected for unit testing */
  openExternalUrl?: (url: string) => boolean;
  /** Optional fetch implementation injected for unit testing */
  fetchImpl?: typeof fetch;
}

interface UploadReceiptApiResponse {
  ok: boolean;
  token?: string;
  pdfPath?: string;
  error?: string;
}

// Cache hosted PDF URLs per invoiceId for the browser session to avoid duplicate uploads on resend
const hostedPdfUrlCache = new Map<string, string>();

export function clearHostedPdfCache(): void {
  hostedPdfUrlCache.clear();
}

export function buildWhatsAppUrl(mobile: string, formattedBill: string): string {
  const digits = normalizeIndianMobile(mobile);
  if (!isValidIndianMobile(digits)) {
    throw new Error('Valid 10-digit Indian mobile number is required for WhatsApp delivery.');
  }
  return `https://wa.me/91${digits}?text=${encodeURIComponent(formattedBill)}`;
}

export function buildSmsUrl(mobile: string, formattedBill: string): string {
  const digits = normalizeIndianMobile(mobile);
  if (!isValidIndianMobile(digits)) {
    throw new Error('Valid 10-digit Indian mobile number is required for SMS delivery.');
  }
  return `sms:+91${digits}?body=${encodeURIComponent(formattedBill)}`;
}

/**
 * Returns true if the app is running on localhost / private preview where a hosted PDF URL
 * might not be publicly reachable on a customer's external mobile phone until published.
 */
export function isLocalOrPreviewHost(): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  const host = window.location.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.local') ||
    host.includes('ais-dev-')
  ) {
    return true;
  }
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function openExternalUrlSafely(url: string): boolean {
  if (typeof window === 'undefined') {
    return false;
  }
  try {
    // For sms: protocol, an anchor click avoids opening an empty blank browser tab
    if (url.startsWith('sms:')) {
      const link = document.createElement('a');
      link.href = url;
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return true;
    }

    // Open without 'noopener' in windowFeatures (which per HTML spec always returns null even on success),
    // then immediately detach popup.opener to preserve reverse-tabnabbing protection.
    const popup = window.open(url, '_blank');
    if (!popup || popup.closed) {
      return false;
    }
    try {
      popup.opener = null;
    } catch {
      // Cross-origin opener assignment may throw in strict sandboxes; tab still opened safely
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Uploads a generated PDF receipt base64 to POST /api/receipts and returns the absolute hosted URL,
 * or undefined gracefully if the upload endpoint is unreachable.
 */
export async function uploadHostedPdfReceipt(
  invoiceId: string,
  pdfBase64: string,
  options: { fetchImpl?: typeof fetch; origin?: string; bypassCache?: boolean } = {}
): Promise<string | undefined> {
  if (!options.bypassCache) {
    const cached = hostedPdfUrlCache.get(invoiceId);
    if (cached) {
      return cached;
    }
  }

  if (!options.fetchImpl && typeof navigator !== 'undefined' && navigator.onLine === false) {
    return undefined;
  }

  const fetcher = options.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetcher) {
    return undefined;
  }

  const origin =
    options.origin ??
    (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');

  try {
    const response = await fetcher('/api/receipts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        invoiceId,
        pdfBase64,
      }),
    });

    if (!response.ok) {
      return undefined;
    }

    const payload = (await response.json().catch(() => null)) as UploadReceiptApiResponse | null;
    if (!payload?.ok || !payload.pdfPath) {
      return undefined;
    }

    const fullUrl = origin ? `${origin.replace(/\/$/, '')}${payload.pdfPath}` : payload.pdfPath;
    if (!options.bypassCache) {
      hostedPdfUrlCache.set(invoiceId, fullUrl);
    }
    return fullUrl;
  } catch {
    return undefined;
  }
}

/**
 * Generates an invoice's PDF asset and uploads it to the server receipt host (gracefully returning
 * undefined pdfUrl if the upload fails so delivery always succeeds with full text fallback).
 */
export async function prepareInvoicePdfDelivery(
  invoice: Invoice,
  settings: ShopSettings,
  options: {
    summary?: CartSummary;
    fetchImpl?: typeof fetch;
    origin?: string;
    bypassCache?: boolean;
  } = {}
): Promise<{ asset: InvoicePdfAsset; pdfUrl?: string }> {
  const summary =
    options.summary ?? reconstructCartSummaryFromInvoice(invoice, settings.enableGst);
  const asset = generateInvoicePdfAsset(invoice, settings, summary);
  const pdfUrl = await uploadHostedPdfReceipt(invoice.invoiceId, asset.base64, {
    fetchImpl: options.fetchImpl,
    origin: options.origin,
    bypassCache: options.bypassCache,
  });
  return { asset, pdfUrl };
}

/**
 * Dual-mode automated bill delivery router (Phase 5.1 upgraded with personalized greeting & PDF hosting).
 * - Automatically generates & uploads the official PDF receipt to POST /api/receipts before dispatch.
 * - Includes the hosted PDF link in WhatsApp/SMS greetings, and forwards pdfUrl + pdfBase64 + pdfFilename to Webhook APIs.
 * - Gracefully falls back to full text bill + warm greeting if PDF hosting is unreachable.
 */
export async function dispatchBillToCustomer(
  invoice: Invoice,
  settings: ShopSettings,
  repo: Pick<IStorageRepository, 'updateInvoiceDeliveryStatus'>,
  options: DispatchOptions = {}
): Promise<DeliveryDispatchResult> {
  const digits = normalizeIndianMobile(invoice.customerMobile);
  const autoUpload = options.autoUploadPdf !== false;

  let pdfAsset = options.pdfAsset;
  let pdfUrl = options.pdfUrl;

  if (!pdfAsset && (autoUpload || settings.deliveryMode === 'webhook_api')) {
    try {
      const summary =
        options.summary ?? reconstructCartSummaryFromInvoice(invoice, settings.enableGst);
      pdfAsset = generateInvoicePdfAsset(invoice, settings, summary);
    } catch {
      // Fall back cleanly to text-only bill if PDF generation throws
    }
  }

  if (!pdfUrl && autoUpload && pdfAsset && isValidIndianMobile(digits)) {
    pdfUrl = await uploadHostedPdfReceipt(invoice.invoiceId, pdfAsset.base64, {
      fetchImpl: options.fetchImpl,
      origin: options.origin,
      bypassCache: Boolean(options.fetchImpl),
    });
  }

  const formattedBill = formatBillForMessaging(invoice, settings, { pdfUrl });

  if (!isValidIndianMobile(digits)) {
    return {
      status: 'pending',
      channel: 'guest',
      message: 'Walk-in Guest — add a +91 mobile number below to send this bill.',
      formattedBill,
      pdfUrl,
    };
  }

  const whatsAppUrl = buildWhatsAppUrl(digits, formattedBill);
  const smsUrl = buildSmsUrl(digits, formattedBill);
  const mode = options.forceMode ?? settings.deliveryMode;

  if (mode === 'webhook_api') {
    const trimmedWebhook = settings.webhookUrl.trim();
    if (!trimmedWebhook) {
      const updated = repo.updateInvoiceDeliveryStatus(invoice.invoiceId, 'failed');
      return {
        status: 'failed',
        channel: 'webhook_api',
        message:
          'Webhook URL is not configured in Settings. Tap below for WhatsApp or SMS fallback.',
        formattedBill,
        pdfUrl,
        fallbackWhatsAppUrl: whatsAppUrl,
        fallbackSmsUrl: smsUrl,
        updatedInvoice: updated,
      };
    }

    const fetcher = options.fetchImpl ?? fetch;
    try {
      const response = await fetcher('/api/send-bill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhookUrl: trimmedWebhook,
          webhookApiKey: settings.webhookApiKey.trim() || undefined,
          mobile: digits,
          invoiceId: invoice.invoiceId,
          shopName: settings.shopName,
          grandTotal: invoice.grandTotal,
          formattedBill,
          invoice,
          pdfUrl,
          pdfBase64: pdfAsset?.base64,
          pdfFilename: pdfAsset?.filename,
        }),
      });

      const payload = (await response.json().catch(() => null)) as SendBillApiResponse | null;
      if (response.ok && payload?.ok) {
        const updated = repo.updateInvoiceDeliveryStatus(invoice.invoiceId, 'sent');
        return {
          status: 'sent',
          channel: 'webhook_api',
          message: payload.message || 'Bill & PDF auto-sent via Webhook API.',
          formattedBill,
          pdfUrl,
          fallbackWhatsAppUrl: whatsAppUrl,
          fallbackSmsUrl: smsUrl,
          updatedInvoice: updated,
        };
      }

      const updated = repo.updateInvoiceDeliveryStatus(invoice.invoiceId, 'failed');
      return {
        status: 'failed',
        channel: 'webhook_api',
        message:
          payload?.message ||
          `Webhook failed (HTTP ${response.status}) — tap below for instant WhatsApp or SMS fallback.`,
        formattedBill,
        pdfUrl,
        fallbackWhatsAppUrl: whatsAppUrl,
        fallbackSmsUrl: smsUrl,
        updatedInvoice: updated,
      };
    } catch {
      const updated = repo.updateInvoiceDeliveryStatus(invoice.invoiceId, 'failed');
      return {
        status: 'failed',
        channel: 'webhook_api',
        message:
          'Could not reach bill webhook service — tap below for instant WhatsApp or SMS fallback.',
        formattedBill,
        pdfUrl,
        fallbackWhatsAppUrl: whatsAppUrl,
        fallbackSmsUrl: smsUrl,
        updatedInvoice: updated,
      };
    }
  }

  const openUrl = options.openExternalUrl ?? openExternalUrlSafely;
  const targetUrl = mode === 'sms_instant' ? smsUrl : whatsAppUrl;
  const opened = openUrl(targetUrl);

  if (opened) {
    const updated = repo.updateInvoiceDeliveryStatus(invoice.invoiceId, 'opened');
    return {
      status: 'opened',
      channel: mode,
      message:
        mode === 'sms_instant'
          ? pdfUrl
            ? 'SMS composer opened with greeting & PDF bill link.'
            : 'SMS composer opened with greeting & itemized receipt.'
          : pdfUrl
            ? 'WhatsApp opened with personalized greeting & PDF bill link.'
            : 'WhatsApp opened with personalized greeting & itemized receipt.',
      formattedBill,
      pdfUrl,
      popupBlocked: false,
      directUrl: targetUrl,
      fallbackWhatsAppUrl: whatsAppUrl,
      fallbackSmsUrl: smsUrl,
      updatedInvoice: updated,
    };
  }

  return {
    status: 'pending',
    channel: mode,
    message:
      mode === 'sms_instant'
        ? 'Tap Send via SMS below to open your messaging app.'
        : 'Browser blocked automatic popup — tap Send via WhatsApp below.',
    formattedBill,
    pdfUrl,
    popupBlocked: true,
    directUrl: targetUrl,
    fallbackWhatsAppUrl: whatsAppUrl,
    fallbackSmsUrl: smsUrl,
  };
}

/**
 * Tests a shop's configured HTTPS Webhook endpoint via the server-side /api/send-bill proxy
 * using a clean sample payload.
 */
export async function testWebhookConnection(
  settings: ShopSettings,
  fetchImpl: typeof fetch = fetch
): Promise<SendBillApiResponse> {
  const testMobile = isValidIndianMobile(normalizeIndianMobile(settings.phone))
    ? normalizeIndianMobile(settings.phone)
    : '9876543210';

  const sampleBill = [
    '🙏 Namaste Valued Customer!',
    `Thank you for shopping at *${settings.shopName.trim() || 'MallScan POS'}*!`,
    'Webhook Connectivity Test · Bill No: TEST-0001',
    '*GRAND TOTAL: ₹100.00*',
    `— Team ${settings.shopName.trim() || 'MallScan POS'}`,
  ].join('\n');

  try {
    const response = await fetchImpl('/api/send-bill', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhookUrl: settings.webhookUrl.trim(),
        webhookApiKey: settings.webhookApiKey.trim() || undefined,
        mobile: testMobile,
        invoiceId: 'TEST-0001',
        shopName: settings.shopName,
        grandTotal: 100,
        formattedBill: sampleBill,
        invoice: {
          invoiceId: 'TEST-0001',
          timestamp: new Date().toISOString(),
          customerMobile: testMobile,
          grandTotal: 100,
          paymentMethod: 'upi',
          testPing: true,
        },
      }),
    });

    const data = (await response.json().catch(() => null)) as SendBillApiResponse | null;
    if (data && typeof data.ok === 'boolean') {
      return data;
    }
    return {
      ok: false,
      statusCode: response.status,
      message: `Unexpected response (HTTP ${response.status}).`,
    };
  } catch {
    return {
      ok: false,
      statusCode: 502,
      message: 'Network error while testing webhook endpoint.',
    };
  }
}
