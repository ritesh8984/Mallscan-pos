import test from 'node:test';
import assert from 'node:assert/strict';
import type { Invoice } from '../types/pos';
import {
  computeSalesKpis,
  filterInvoices,
  getIstDateKey,
  isInvoiceInDateRange,
  serializeSalesToCsv,
} from './salesAnalytics';

function makeInvoice(id: string, overrides: Partial<Invoice> = {}): Invoice {
  return {
    invoiceId: id,
    timestamp: '2026-03-15T10:00:00.000Z', // 2026-03-15 15:30 IST
    customerMobile: '9876543210',
    customerName: 'Rohan Mehta',
    items: [
      {
        barcode: '8901719110016',
        name: 'Parle-G Gold Biscuits',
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
    deliveryStatus: 'opened',
    ...overrides,
  };
}

test('getIstDateKey respects Asia/Kolkata UTC+5:30 day boundaries', () => {
  // 2026-03-15 20:00 UTC is 2026-03-16 01:30 IST
  assert.equal(getIstDateKey('2026-03-15T20:00:00.000Z'), '2026-03-16');
  assert.equal(getIstDateKey('2026-03-15T10:00:00.000Z'), '2026-03-15');
});

test('isInvoiceInDateRange filters Today, Last 7 Days, and All Time in IST', () => {
  const now = new Date('2026-03-15T12:00:00.000Z'); // 2026-03-15 IST
  assert.equal(isInvoiceInDateRange('2026-03-15T04:00:00.000Z', 'today', now), true);
  assert.equal(isInvoiceInDateRange('2026-03-14T10:00:00.000Z', 'today', now), false);
  assert.equal(isInvoiceInDateRange('2026-03-09T10:00:00.000Z', 'last_7_days', now), true);
  assert.equal(isInvoiceInDateRange('2026-03-08T10:00:00.000Z', 'last_7_days', now), false);
  assert.equal(isInvoiceInDateRange('2026-01-01T10:00:00.000Z', 'all', now), true);
});

test('filterInvoices searches mobile, name, invoice ID, and filters payment/delivery status', () => {
  const now = new Date('2026-03-15T14:00:00.000Z');
  const invoices = [
    makeInvoice('INV-2026-0001', { paymentMethod: 'upi', deliveryStatus: 'sent', grandTotal: 120 }),
    makeInvoice('INV-2026-0002', {
      customerMobile: '9988776655',
      customerName: 'Sneha Iyer',
      paymentMethod: 'cash',
      deliveryStatus: 'failed',
      grandTotal: 250,
    }),
    makeInvoice('INV-2026-0003', {
      timestamp: '2026-03-10T10:00:00.000Z',
      customerMobile: '',
      customerName: undefined,
      paymentMethod: 'card',
      deliveryStatus: 'pending',
      grandTotal: 90,
    }),
  ];

  const todayAll = filterInvoices(
    invoices,
    { dateRange: 'today', searchQuery: '', paymentMethod: 'all', deliveryStatus: 'all' },
    now
  );
  assert.equal(todayAll.length, 2);

  const byMobile = filterInvoices(
    invoices,
    { dateRange: 'all', searchQuery: '99887', paymentMethod: 'all', deliveryStatus: 'all' },
    now
  );
  assert.deepEqual(
    byMobile.map((i) => i.invoiceId),
    ['INV-2026-0002']
  );

  const byStatus = filterInvoices(
    invoices,
    { dateRange: 'all', searchQuery: '', paymentMethod: 'card', deliveryStatus: 'pending' },
    now
  );
  assert.deepEqual(
    byStatus.map((i) => i.invoiceId),
    ['INV-2026-0003']
  );
});

test('computeSalesKpis computes revenue, bill count, units sold, avg bill value, and payment splits', () => {
  const invoices = [
    makeInvoice('INV-1', { grandTotal: 100, paymentMethod: 'upi' }),
    makeInvoice('INV-2', { grandTotal: 200, paymentMethod: 'cash' }),
    makeInvoice('INV-3', { grandTotal: 300, paymentMethod: 'card' }),
  ];
  const kpis = computeSalesKpis(invoices);
  assert.equal(kpis.totalRevenue, 600);
  assert.equal(kpis.billCount, 3);
  assert.equal(kpis.totalUnitsSold, 6);
  assert.equal(kpis.avgBillValue, 200);
  assert.deepEqual(kpis.paymentBreakdown, { upi: 100, cash: 200, card: 300 });
});

test('serializeSalesToCsv neutralizes spreadsheet formula injection in customer names', () => {
  const csv = serializeSalesToCsv([
    makeInvoice('INV-2026-0009', { customerName: '=CMD|calc!A0' }),
  ]);
  assert.ok(csv.includes("'=CMD|calc!A0"));
  assert.ok(csv.includes('Invoice ID,Date & Time (IST)'));
});

test('computeSalesKpis computes Net Revenue (Gross - Refunds) and deducts refunds per refundMethod', () => {
  const invoices = [
    makeInvoice('INV-1', {
      grandTotal: 200,
      paymentMethod: 'upi',
      refundedTotal: 50,
      returnStatus: 'partial',
      returns: [
        {
          returnId: 'RET-INV-1-1',
          timestamp: '2026-03-15T12:00:00.000Z',
          items: [
            {
              barcode: '8901719110016',
              name: 'Parle-G Gold Biscuits',
              returnedQty: 1,
              refundAmount: 50,
              restocked: true,
            },
          ],
          totalRefund: 50,
          refundMethod: 'cash',
          reason: 'Customer Changed Mind',
        },
      ],
    }),
    makeInvoice('INV-2', { grandTotal: 150, paymentMethod: 'cash' }),
  ];

  const kpis = computeSalesKpis(invoices);
  assert.equal(kpis.grossRevenue, 350);
  assert.equal(kpis.totalRefunds, 50);
  assert.equal(kpis.netRevenue, 300);
  assert.equal(kpis.totalRevenue, 300);
  assert.equal(kpis.refundedBillsCount, 1);
  assert.deepEqual(kpis.paymentBreakdown, { upi: 200, cash: 100, card: 0 });
});

