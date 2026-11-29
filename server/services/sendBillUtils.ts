import dns from 'node:dns/promises';
import net from 'node:net';

export interface ValidatedSendBillPayload {
  webhookUrl: string;
  webhookApiKey?: string;
  mobile: string;
  invoiceId: string;
  shopName: string;
  grandTotal: number;
  formattedBill: string;
  invoice?: Record<string, unknown>;
  pdfUrl?: string;
  pdfBase64?: string;
  pdfFilename?: string;
}

export type ValidationResult<T> =
  | { valid: true; data: T }
  | { valid: false; message: string };

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((octet) => Number.parseInt(octet, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;

  // 0.0.0.0/8 (current network), 10.0.0.0/8 (private), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) return true;
  // 100.64.0.0/10 (Carrier-grade NAT / shared address space)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 169.254.0.0/16 (Link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (Private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (Private)
  if (a === 192 && b === 168) return true;
  // 192.0.0.0/24, 192.0.2.0/24, 198.18.0.0/15, 224.0.0.0/4+ (multicast/reserved)
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;

  return false;
}

function isPrivateIpv6(rawIp: string): boolean {
  const ip = rawIp.toLowerCase().replace(/^\[|\]$/g, '');
  if (ip === '::' || ip === '::1') return true;

  // IPv4-mapped IPv6: ::ffff:127.0.0.1 or ::ffff:7f00:1
  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) {
      return isPrivateIpv4(mapped);
    }
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateIpv4(ipv4);
      }
    }
    return true;
  }

  // Unique local addresses fc00::/7 (fc.. / fd..)
  if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
  // Link-local fe80::/10 (fe80..febf)
  if (/^fe[89ab][0-9a-f]:/.test(ip)) return true;
  // Multicast ff00::/8
  if (ip.startsWith('ff')) return true;

  return false;
}

/**
 * Returns true if the given IPv4 or IPv6 literal is loopback, private, link-local,
 * metadata, multicast, or otherwise unsafe for outbound server webhooks.
 */
export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(cleaned);
  if (version === 4) {
    return isPrivateIpv4(cleaned);
  }
  if (version === 6) {
    return isPrivateIpv6(cleaned);
  }
  return true;
}

function isForbiddenHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!lower) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }

  // Reject bare numeric/octal/hex host representations that bypass simple IP regexes
  const unbracketed = lower.replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed) !== 0) {
    return isPrivateOrReservedIp(unbracketed);
  }
  if (/^\d+$/.test(unbracketed) || /^0x[0-9a-f]+$/i.test(unbracketed)) {
    return true;
  }

  // Require at least one dot in public domain names
  if (!lower.includes('.')) {
    return true;
  }

  return false;
}

/**
 * Validates that a webhook URL is strictly HTTPS, has no embedded credentials,
 * and targets a public hostname (not localhost, metadata, or private IP literals).
 */
export function validateWebhookUrl(rawUrl: unknown): ValidationResult<URL> {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return { valid: false, message: 'Webhook URL is required.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048) {
    return { valid: false, message: 'Webhook URL is too long.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, message: 'Invalid Webhook URL format.' };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      message: 'Webhook URL must use HTTPS (https://) for secure bill delivery.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      message: 'Webhook URL must not contain embedded credentials.',
    };
  }

  if (isForbiddenHostname(parsed.hostname)) {
    return {
      valid: false,
      message: 'Webhook URL cannot target localhost, private networks, or internal hosts.',
    };
  }

  return { valid: true, data: parsed };
}

/**
 * Resolves the hostname via DNS and verifies that every returned IPv4/IPv6 address
 * is publicly routable (prevents DNS rebinding / private IP bypass).
 */
export async function assertPublicWebhookHost(hostname: string): Promise<ValidationResult<true>> {
  const unbracketed = hostname.trim().replace(/^\[|\]$/g, '');
  if (net.isIP(unbracketed) !== 0) {
    if (isPrivateOrReservedIp(unbracketed)) {
      return {
        valid: false,
        message: 'Webhook host resolves to a restricted private or loopback IP address.',
      };
    }
    return { valid: true, data: true };
  }

  try {
    const records = await dns.lookup(unbracketed, { all: true });
    if (!records || records.length === 0) {
      return { valid: false, message: 'Webhook hostname could not be resolved.' };
    }
    for (const record of records) {
      if (isPrivateOrReservedIp(record.address)) {
        return {
          valid: false,
          message: 'Webhook host resolves to a restricted private or loopback IP address.',
        };
      }
    }
    return { valid: true, data: true };
  } catch {
    return {
      valid: false,
      message: 'Could not resolve webhook hostname. Check the URL and network connection.',
    };
  }
}

export function validateSendBillRequest(body: unknown): ValidationResult<ValidatedSendBillPayload> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { valid: false, message: 'Invalid request body.' };
  }

  const record = body as Record<string, unknown>;

  const urlCheck = validateWebhookUrl(record.webhookUrl);
  if (!urlCheck.valid) {
    return urlCheck;
  }

  const mobile = typeof record.mobile === 'string' ? record.mobile.replace(/\D/g, '') : '';
  if (!INDIAN_MOBILE_REGEX.test(mobile)) {
    return {
      valid: false,
      message: 'Customer mobile must be a valid 10-digit Indian number starting with 6–9.',
    };
  }

  const invoiceId =
    typeof record.invoiceId === 'string' ? record.invoiceId.trim().slice(0, 80) : '';
  if (!invoiceId) {
    return { valid: false, message: 'Invoice ID is required.' };
  }

  const shopName =
    typeof record.shopName === 'string' && record.shopName.trim().length > 0
      ? record.shopName.trim().slice(0, 140)
      : 'MallScan POS';

  const grandTotal =
    typeof record.grandTotal === 'number' && Number.isFinite(record.grandTotal) && record.grandTotal >= 0
      ? Math.round(record.grandTotal * 100) / 100
      : 0;

  const formattedBill =
    typeof record.formattedBill === 'string' ? record.formattedBill.trim() : '';
  if (!formattedBill) {
    return { valid: false, message: 'Formatted receipt message is required.' };
  }
  if (formattedBill.length > 20000) {
    return { valid: false, message: 'Formatted receipt message exceeds size limit.' };
  }

  const webhookApiKey =
    typeof record.webhookApiKey === 'string' && record.webhookApiKey.trim().length > 0
      ? record.webhookApiKey.trim().slice(0, 512)
      : undefined;

  const invoice =
    typeof record.invoice === 'object' && record.invoice !== null && !Array.isArray(record.invoice)
      ? (record.invoice as Record<string, unknown>)
      : undefined;

  let pdfUrl: string | undefined;
  if (typeof record.pdfUrl === 'string' && record.pdfUrl.trim().length > 0) {
    const rawPdfUrl = record.pdfUrl.trim();
    if (rawPdfUrl.length <= 2048) {
      try {
        const parsedPdfUrl = new URL(rawPdfUrl);
        if (parsedPdfUrl.protocol === 'https:' || parsedPdfUrl.protocol === 'http:') {
          pdfUrl = parsedPdfUrl.toString();
        }
      } catch {
        // Ignore malformed optional pdfUrl
      }
    }
  }

  let pdfBase64: string | undefined;
  if (typeof record.pdfBase64 === 'string' && record.pdfBase64.trim().length > 0) {
    const cleaned = record.pdfBase64.trim().replace(/\s+/g, '');
    if (cleaned.length <= 2_900_000 && /^[A-Za-z0-9+/]+={0,2}$/.test(cleaned)) {
      pdfBase64 = cleaned;
    }
  }

  let pdfFilename: string | undefined;
  if (typeof record.pdfFilename === 'string' && record.pdfFilename.trim().length > 0) {
    const trimmedName = record.pdfFilename.trim();
    if (/^[A-Za-z0-9._-]{1,80}$/.test(trimmedName)) {
      pdfFilename = trimmedName;
    }
  }

  return {
    valid: true,
    data: {
      webhookUrl: urlCheck.data.toString(),
      webhookApiKey,
      mobile,
      invoiceId,
      shopName,
      grandTotal,
      formattedBill,
      invoice,
      pdfUrl,
      pdfBase64,
      pdfFilename,
    },
  };
}
