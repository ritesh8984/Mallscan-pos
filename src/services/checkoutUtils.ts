import type { DeliveryMode, PaymentMethod } from '../types/pos';
import { roundMoney } from './billingEngine';

export interface UpiUriParams {
  upiId: string;
  shopName: string;
  amount: number;
  invoiceId: string;
}

export interface CashEvaluation {
  status: 'empty' | 'shortfall' | 'exact' | 'change';
  receivedAmount: number;
  changeAmount: number;
  shortfallAmount: number;
  canConfirm: boolean;
}

/**
 * Builds a standard NPCI UPI payment URI for QR code generation.
 * Returns null if `upiId` is blank.
 */
export function buildUpiPaymentUri({
  upiId,
  shopName,
  amount,
  invoiceId,
}: UpiUriParams): string | null {
  const cleanUpi = upiId.trim();
  if (!cleanUpi) {
    return null;
  }
  const cleanShop = shopName.trim() || 'MallScan Store';
  const cleanInvoice = invoiceId.trim() || 'POS-BILL';
  const safeAmount = Math.max(0, roundMoney(amount)).toFixed(2);

  return (
    `upi://pay?pa=${encodeURIComponent(cleanUpi)}` +
    `&pn=${encodeURIComponent(cleanShop)}` +
    `&am=${safeAmount}` +
    `&cu=INR` +
    `&tn=${encodeURIComponent(cleanInvoice)}`
  );
}

/**
 * Evaluates tendered cash against the payable grand total.
 * Disables confirmation whenever tendered cash is missing or less than grandTotal
 * (unless grandTotal itself is 0).
 */
export function evaluateCashPayment(
  grandTotal: number,
  rawReceived: string
): CashEvaluation {
  const payable = Math.max(0, roundMoney(grandTotal));
  const trimmed = rawReceived.trim();

  if (payable === 0) {
    const parsedZero = trimmed === '' ? 0 : Number(trimmed);
    const received = Number.isFinite(parsedZero) && parsedZero >= 0 ? roundMoney(parsedZero) : 0;
    return {
      status: received > 0 ? 'change' : 'exact',
      receivedAmount: received,
      changeAmount: received,
      shortfallAmount: 0,
      canConfirm: true,
    };
  }

  if (trimmed === '') {
    return {
      status: 'empty',
      receivedAmount: 0,
      changeAmount: 0,
      shortfallAmount: payable,
      canConfirm: false,
    };
  }

  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) {
    return {
      status: 'shortfall',
      receivedAmount: 0,
      changeAmount: 0,
      shortfallAmount: payable,
      canConfirm: false,
    };
  }

  const received = roundMoney(parsed);
  if (received < payable) {
    return {
      status: 'shortfall',
      receivedAmount: received,
      changeAmount: 0,
      shortfallAmount: roundMoney(payable - received),
      canConfirm: false,
    };
  }

  const change = roundMoney(received - payable);
  return {
    status: change === 0 ? 'exact' : 'change',
    receivedAmount: received,
    changeAmount: change,
    shortfallAmount: 0,
    canConfirm: true,
  };
}

/**
 * Formats an amount strictly in ASCII `Rs. X.XX` for jsPDF standard fonts
 * (Courier/Helvetica cannot render the Unicode ₹ symbol).
 */
export function formatRsForPdf(amount: number): string {
  const safe = Number.isFinite(amount) ? roundMoney(amount) : 0;
  const isNegative = safe < 0;
  const absFormatted = Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return isNegative ? `-Rs. ${absFormatted}` : `Rs. ${absFormatted}`;
}

/**
 * Formats an ISO timestamp into crisp IST display text (100% ASCII for thermal PDFs & UI).
 * Example: "28 Nov 2026, 08:30 PM IST"
 */
export function formatIstDateTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return isoTimestamp;
  }

  try {
    const formatter = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    const parts = formatter.formatToParts(date);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((part) => part.type === type)?.value ?? '';
    const day = get('day');
    const month = get('month');
    const year = get('year');
    const hour = get('hour');
    const minute = get('minute');
    const dayPeriod = get('dayPeriod').toUpperCase();
    return `${day} ${month} ${year}, ${hour}:${minute} ${dayPeriod} IST`;
  } catch {
    return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  }
}

export function formatDeliveryModeLabel(mode: DeliveryMode): string {
  switch (mode) {
    case 'whatsapp_instant':
      return 'WhatsApp Instant';
    case 'sms_instant':
      return 'SMS Instant';
    case 'webhook_api':
      return 'Webhook API';
  }
}

export function formatPaymentMethodLabel(method: PaymentMethod): string {
  switch (method) {
    case 'upi':
      return 'UPI';
    case 'cash':
      return 'Cash';
    case 'card':
      return 'Card';
    case 'khata':
      return 'Khata';
  }
}
