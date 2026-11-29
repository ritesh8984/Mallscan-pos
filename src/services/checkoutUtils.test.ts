import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildUpiPaymentUri,
  evaluateCashPayment,
  formatDeliveryModeLabel,
  formatIstDateTime,
  formatPaymentMethodLabel,
  formatRsForPdf,
} from './checkoutUtils';

test('buildUpiPaymentUri produces valid NPCI UPI URI with encoded params and 2-decimal amount', () => {
  const uri = buildUpiPaymentUri({
    upiId: 'smartmart@upi',
    shopName: 'SmartMart Superstore',
    amount: 373.35,
    invoiceId: 'INV-2026-0001',
  });

  assert.equal(
    uri,
    'upi://pay?pa=smartmart%40upi&pn=SmartMart%20Superstore&am=373.35&cu=INR&tn=INV-2026-0001'
  );
  assert.equal(
    buildUpiPaymentUri({
      upiId: '   ',
      shopName: 'SmartMart',
      amount: 100,
      invoiceId: 'INV-1',
    }),
    null
  );
});

test('evaluateCashPayment calculates shortfall, exact tender, and change accurately', () => {
  const empty = evaluateCashPayment(245.5, '');
  assert.equal(empty.status, 'empty');
  assert.equal(empty.canConfirm, false);
  assert.equal(empty.shortfallAmount, 245.5);

  const short = evaluateCashPayment(245.5, '200');
  assert.equal(short.status, 'shortfall');
  assert.equal(short.canConfirm, false);
  assert.equal(short.shortfallAmount, 45.5);
  assert.equal(short.changeAmount, 0);

  const exact = evaluateCashPayment(245.5, '245.50');
  assert.equal(exact.status, 'exact');
  assert.equal(exact.canConfirm, true);
  assert.equal(exact.changeAmount, 0);

  const change = evaluateCashPayment(245.5, '500');
  assert.equal(change.status, 'change');
  assert.equal(change.canConfirm, true);
  assert.equal(change.changeAmount, 254.5);
  assert.equal(change.shortfallAmount, 0);

  const zeroTotal = evaluateCashPayment(0, '');
  assert.equal(zeroTotal.canConfirm, true);
});

test('formatRsForPdf uses crisp ASCII Rs. format with zero Unicode Rupee glyphs', () => {
  assert.equal(formatRsForPdf(125), 'Rs. 125.00');
  assert.equal(formatRsForPdf(1245.5), 'Rs. 1,245.50');
  assert.equal(formatRsForPdf(-29.65), '-Rs. 29.65');
  assert.equal(formatRsForPdf(125).includes('₹'), false);
});

test('formatIstDateTime outputs readable ASCII IST string and labels match expected modes', () => {
  const formatted = formatIstDateTime('2026-11-28T15:00:00.000Z');
  assert.equal(formatted.includes('IST'), true);
  assert.equal(formatted.includes('28 Nov 2026'), true);
  assert.equal(formatted.includes('08:30 PM'), true);

  assert.equal(formatDeliveryModeLabel('whatsapp_instant'), 'WhatsApp Instant');
  assert.equal(formatDeliveryModeLabel('sms_instant'), 'SMS Instant');
  assert.equal(formatDeliveryModeLabel('webhook_api'), 'Webhook API');

  assert.equal(formatPaymentMethodLabel('upi'), 'UPI');
  assert.equal(formatPaymentMethodLabel('cash'), 'Cash');
  assert.equal(formatPaymentMethodLabel('card'), 'Card');
});
