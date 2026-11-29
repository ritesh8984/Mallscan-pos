import test from 'node:test';
import assert from 'node:assert/strict';
import type { DeliveryStatus, Invoice, ShopSettings } from '../types/pos';
import {
  buildSmsUrl,
  buildWhatsAppUrl,
  clearHostedPdfCache,
  dispatchBillToCustomer,
} from './deliveryRouter';
import { createDefaultShopSettings } from './storageRepo';

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    invoiceId: 'INV-2026-0005',
    timestamp: '2026-03-15T12:00:00.000Z',
    customerMobile: '9876543210',
    customerName: 'Priya Nair',
    items: [
      {
        barcode: '8901719110016',
        name: 'Parle-G Gold Biscuits',
        packSize: '100g',
        unitPrice: 10,
        mrp: 10,
        gstRate: 18,
        quantity: 2,
        discountAmount: 0,
        lineTotal: 20,
      },
    ],
    subtotal: 20,
    discountTotal: 0,
    taxTotal: 3.05,
    grandTotal: 20,
    paymentMethod: 'upi',
    deliveryMode: 'whatsapp_instant',
    deliveryStatus: 'pending',
    ...overrides,
  };
}

function makeMockRepo(invoice: Invoice) {
  let current = { ...invoice };
  const calls: DeliveryStatus[] = [];
  return {
    calls,
    updateInvoiceDeliveryStatus(invoiceId: string, status: DeliveryStatus): Invoice | undefined {
      if (invoiceId !== current.invoiceId) return undefined;
      calls.push(status);
      current = { ...current, deliveryStatus: status };
      return current;
    },
  };
}

test('buildWhatsAppUrl and buildSmsUrl encode Indian +91 numbers and bill text safely', () => {
  const wa = buildWhatsAppUrl('9876543210', '*SmartMart*\nTotal: ₹20.00');
  assert.ok(wa.startsWith('https://wa.me/919876543210?text='));
  assert.ok(wa.includes('%E2%82%B920.00'));

  const sms = buildSmsUrl('9876543210', 'Total: ₹20.00');
  assert.ok(sms.startsWith('sms:+919876543210?body='));

  assert.throws(() => buildWhatsAppUrl('1234567890', 'hi'));
});

test('dispatchBillToCustomer skips Walk-in Guest without mutating delivery status', async () => {
  clearHostedPdfCache();
  const guestInvoice = makeInvoice({ customerMobile: '' });
  const repo = makeMockRepo(guestInvoice);
  const res = await dispatchBillToCustomer(guestInvoice, createDefaultShopSettings(), repo, {
    autoUploadPdf: false,
  });
  assert.equal(res.channel, 'guest');
  assert.equal(res.status, 'pending');
  assert.equal(repo.calls.length, 0);
});

test('dispatchBillToCustomer uploads PDF to /api/receipts and injects hosted PDF link into WhatsApp greeting', async () => {
  clearHostedPdfCache();
  const invoice = makeInvoice();
  const repo = makeMockRepo(invoice);
  const settings: ShopSettings = {
    ...createDefaultShopSettings(),
    deliveryMode: 'whatsapp_instant',
  };

  let openedUrl = '';
  const openedRes = await dispatchBillToCustomer(invoice, settings, repo, {
    origin: 'https://mallscan.example.com',
    fetchImpl: (async (input: RequestInfo | URL) => {
      if (String(input) === '/api/receipts') {
        return new Response(
          JSON.stringify({
            ok: true,
            token: '0123456789abcdef0123456789abcdef',
            pdfPath: '/api/receipts/INV-2026-0005/0123456789abcdef0123456789abcdef.pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch,
    openExternalUrl: (url) => {
      openedUrl = url;
      return true;
    },
  });

  assert.equal(openedRes.status, 'opened');
  assert.equal(
    openedRes.pdfUrl,
    'https://mallscan.example.com/api/receipts/INV-2026-0005/0123456789abcdef0123456789abcdef.pdf'
  );
  assert.ok(openedRes.formattedBill.includes('🙏 Namaste Priya Nair!'));
  assert.ok(openedRes.formattedBill.includes(openedRes.pdfUrl!));
  assert.ok(openedUrl.startsWith('https://wa.me/919876543210?text='));
  assert.deepEqual(repo.calls, ['opened']);
});

test('dispatchBillToCustomer gracefully falls back to greeting + text bill if /api/receipts fails', async () => {
  clearHostedPdfCache();
  const invoice = makeInvoice();
  const repo = makeMockRepo(invoice);
  const settings: ShopSettings = {
    ...createDefaultShopSettings(),
    deliveryMode: 'whatsapp_instant',
  };

  const blockedRes = await dispatchBillToCustomer(invoice, settings, repo, {
    fetchImpl: (async () => {
      throw new Error('Network offline');
    }) as typeof fetch,
    openExternalUrl: () => false,
  });

  assert.equal(blockedRes.status, 'pending');
  assert.equal(blockedRes.popupBlocked, true);
  assert.equal(blockedRes.pdfUrl, undefined);
  assert.ok(blockedRes.formattedBill.includes('🙏 Namaste Priya Nair!'));
  assert.equal(blockedRes.formattedBill.includes('Official PDF Bill'), false);
});

test('dispatchBillToCustomer forwards pdfUrl, pdfBase64, and pdfFilename to Webhook API and provides fallbacks on failure', async () => {
  clearHostedPdfCache();
  const invoice = makeInvoice({ deliveryMode: 'webhook_api' });
  const settings: ShopSettings = {
    ...createDefaultShopSettings(),
    deliveryMode: 'webhook_api',
    webhookUrl: 'https://hooks.provider.example/receipts',
    webhookApiKey: 'test-token',
  };

  const capturedBodies: Array<Record<string, unknown>> = [];
  const repoOk = makeMockRepo(invoice);
  const resOk = await dispatchBillToCustomer(invoice, settings, repoOk, {
    origin: 'https://mallscan.example.com',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === '/api/receipts') {
        return new Response(
          JSON.stringify({
            ok: true,
            token: 'abcdef0123456789abcdef0123456789',
            pdfPath: '/api/receipts/INV-2026-0005/abcdef0123456789abcdef0123456789.pdf',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({ ok: true, statusCode: 200, message: 'Delivered' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch,
  });

  assert.equal(resOk.status, 'sent');
  assert.equal(resOk.channel, 'webhook_api');
  const capturedWebhookBody = capturedBodies[0];
  assert.ok(capturedWebhookBody);
  assert.equal(capturedWebhookBody.pdfFilename, 'INV-2026-0005.pdf');
  assert.equal(
    capturedWebhookBody.pdfUrl,
    'https://mallscan.example.com/api/receipts/INV-2026-0005/abcdef0123456789abcdef0123456789.pdf'
  );
  assert.equal(typeof capturedWebhookBody.pdfBase64, 'string');
  assert.ok((capturedWebhookBody.pdfBase64 as string).length > 100);
  assert.deepEqual(repoOk.calls, ['sent']);

  // Upstream failure -> marks failed + exposes WhatsApp & SMS fallbacks
  const repoFail = makeMockRepo(invoice);
  const resFail = await dispatchBillToCustomer(invoice, settings, repoFail, {
    autoUploadPdf: false,
    fetchImpl: (async () =>
      new Response(JSON.stringify({ ok: false, statusCode: 502, message: 'Upstream down' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch,
  });
  assert.equal(resFail.status, 'failed');
  assert.ok(resFail.fallbackWhatsAppUrl?.startsWith('https://wa.me/919876543210?text='));
  assert.ok(resFail.fallbackSmsUrl?.startsWith('sms:+919876543210?body='));
  assert.deepEqual(repoFail.calls, ['failed']);
});
