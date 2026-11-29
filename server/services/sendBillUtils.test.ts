import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isPrivateOrReservedIp,
  validateSendBillRequest,
  validateWebhookUrl,
} from './sendBillUtils';

test('validateWebhookUrl accepts valid public HTTPS URLs', () => {
  const res = validateWebhookUrl('https://api.provider.com/v1/send-receipt?source=pos');
  assert.equal(res.valid, true);
});

test('validateWebhookUrl rejects non-HTTPS protocols', () => {
  for (const url of [
    'http://api.provider.com/webhook',
    'file:///etc/passwd',
    'ftp://example.com/hook',
    'javascript:alert(1)',
  ]) {
    const res = validateWebhookUrl(url);
    assert.equal(res.valid, false, `Expected ${url} to be rejected`);
  }
});

test('validateWebhookUrl rejects localhost, internal domains, private IPs, and metadata IPs', () => {
  for (const url of [
    'https://localhost/hook',
    'https://sub.localhost:8080/hook',
    'https://printer.local/hook',
    'https://metadata.google.internal/computeMetadata/v1/',
    'https://127.0.0.1/hook',
    'https://10.0.0.5/hook',
    'https://172.16.4.2/hook',
    'https://192.168.1.10/hook',
    'https://169.254.169.254/latest/meta-data/',
    'https://[::1]/hook',
    'https://[::ffff:127.0.0.1]/hook',
    'https://user:pass@api.provider.com/hook',
  ]) {
    const res = validateWebhookUrl(url);
    assert.equal(res.valid, false, `Expected ${url} to be blocked`);
  }
});

test('isPrivateOrReservedIp accurately classifies private vs public IPs', () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('10.12.0.1'), true);
  assert.equal(isPrivateOrReservedIp('172.20.1.5'), true);
  assert.equal(isPrivateOrReservedIp('192.168.0.100'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('100.64.0.1'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('fe80::1'), true);
  assert.equal(isPrivateOrReservedIp('fc00::abcd'), true);
  assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);

  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false);
  assert.equal(isPrivateOrReservedIp('1.1.1.1'), false);
  assert.equal(isPrivateOrReservedIp('172.32.0.1'), false);
  assert.equal(isPrivateOrReservedIp('2606:4700:4700::1111'), false);
});

test('validateSendBillRequest validates mobile, invoiceId, formattedBill, and optional key', () => {
  const valid = validateSendBillRequest({
    webhookUrl: 'https://hooks.example.com/mallscan',
    webhookApiKey: 'secret-token-123',
    mobile: '9876543210',
    invoiceId: 'INV-2026-0001',
    shopName: 'SmartMart Superstore',
    grandTotal: 145.5,
    formattedBill: '*SmartMart*\nGrand Total: ₹145.50',
  });
  assert.equal(valid.valid, true);
  if (valid.valid) {
    assert.equal(valid.data.mobile, '9876543210');
    assert.equal(valid.data.grandTotal, 145.5);
    assert.equal(valid.data.webhookApiKey, 'secret-token-123');
  }

  const badMobile = validateSendBillRequest({
    webhookUrl: 'https://hooks.example.com/mallscan',
    mobile: '1234567890',
    invoiceId: 'INV-2026-0001',
    shopName: 'SmartMart',
    grandTotal: 50,
    formattedBill: 'Bill text',
  });
  assert.equal(badMobile.valid, false);

  const withPdf = validateSendBillRequest({
    webhookUrl: 'https://hooks.example.com/mallscan',
    mobile: '9876543210',
    invoiceId: 'INV-2026-0001',
    shopName: 'SmartMart',
    grandTotal: 50,
    formattedBill: 'Bill text',
    pdfUrl: 'https://shop.example.com/api/receipts/INV-2026-0001/abcdef.pdf',
    pdfBase64: Buffer.from('%PDF-1.4\n%%EOF').toString('base64'),
    pdfFilename: 'INV-2026-0001.pdf',
  });
  assert.equal(withPdf.valid, true);
  if (withPdf.valid) {
    assert.equal(
      withPdf.data.pdfUrl,
      'https://shop.example.com/api/receipts/INV-2026-0001/abcdef.pdf'
    );
    assert.equal(withPdf.data.pdfFilename, 'INV-2026-0001.pdf');
    assert.ok(withPdf.data.pdfBase64 && withPdf.data.pdfBase64.length > 0);
  }
});

