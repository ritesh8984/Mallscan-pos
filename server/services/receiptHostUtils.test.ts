import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  MAX_PDF_BYTES,
  RECEIPT_TTL_MS,
  ReceiptFileStore,
  validateReceiptUploadPayload,
} from './receiptHostUtils';

const VALID_PDF_BYTES = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii');
const VALID_PDF_B64 = VALID_PDF_BYTES.toString('base64');

test('validateReceiptUploadPayload accepts valid invoiceId and %PDF- base64 payload', () => {
  const res = validateReceiptUploadPayload({
    invoiceId: 'INV-2026-0042',
    pdfBase64: VALID_PDF_B64,
  });
  assert.equal(res.valid, true);
  if (res.valid) {
    assert.equal(res.data.invoiceId, 'INV-2026-0042');
    assert.equal(res.data.pdfBuffer.subarray(0, 5).toString('ascii'), '%PDF-');
  }
});

test('validateReceiptUploadPayload rejects path traversal invoiceIds, non-PDF magic bytes, and oversized payloads', () => {
  assert.equal(
    validateReceiptUploadPayload({
      invoiceId: '../etc/passwd',
      pdfBase64: VALID_PDF_B64,
    }).valid,
    false
  );

  assert.equal(
    validateReceiptUploadPayload({
      invoiceId: 'INV-2026-0001',
      pdfBase64: Buffer.from('<html>not a pdf</html>').toString('base64'),
    }).valid,
    false
  );

  const oversized = Buffer.alloc(MAX_PDF_BYTES + 1024, 0x41);
  oversized.write('%PDF-', 0, 'ascii');
  const overRes = validateReceiptUploadPayload({
    invoiceId: 'INV-2026-0001',
    pdfBase64: oversized.toString('base64'),
  });
  assert.equal(overRes.valid, false);
  if (!overRes.valid) {
    assert.equal(overRes.statusCode, 413);
  }
});

test('ReceiptFileStore saves, serves, blocks wrong tokens/traversal, and expires PDFs after 7 days', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mallscan-receipts-test-'));
  try {
    const store = new ReceiptFileStore(tempDir);
    const now = 1_700_000_000_000;

    const saved = await store.savePdf('INV-2026-0007', VALID_PDF_BYTES, now);
    assert.match(saved.token, /^[a-f0-9]{32}$/);
    assert.equal(saved.pdfPath, `/api/receipts/INV-2026-0007/${saved.token}.pdf`);

    const fetched = await store.getPdf('INV-2026-0007', saved.token, now + 1000);
    assert.ok(fetched);
    assert.equal(fetched.filename, 'INV-2026-0007.pdf');
    assert.deepEqual(fetched.buffer, VALID_PDF_BYTES);

    // Wrong token or traversal fails cleanly
    assert.equal(await store.getPdf('INV-2026-0007', 'a'.repeat(32), now + 1000), null);
    assert.equal(await store.getPdf('../evil', saved.token, now + 1000), null);

    // Expired after 7 days
    assert.equal(
      await store.getPdf('INV-2026-0007', saved.token, now + RECEIPT_TTL_MS + 1000),
      null
    );
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
