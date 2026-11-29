import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const MAX_PDF_BYTES = 2 * 1024 * 1024; // 2 MB
export const RECEIPT_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_STORED_RECEIPTS = 500;

const SAFE_INVOICE_ID_REGEX = /^[A-Za-z0-9-]{1,64}$/;
const SAFE_TOKEN_REGEX = /^[a-f0-9]{32}$/;

export interface StoredReceiptRecord {
  invoiceId: string;
  token: string;
  filename: string;
  filePath: string;
  createdAt: number;
  sizeBytes: number;
}

export type ReceiptValidationResult<T> =
  | { valid: true; data: T }
  | { valid: false; statusCode: number; message: string };

export function isValidReceiptInvoiceId(invoiceId: unknown): invoiceId is string {
  return typeof invoiceId === 'string' && SAFE_INVOICE_ID_REGEX.test(invoiceId);
}

export function isValidReceiptToken(token: unknown): token is string {
  return typeof token === 'string' && SAFE_TOKEN_REGEX.test(token);
}

export function validateReceiptUploadPayload(
  body: unknown
): ReceiptValidationResult<{ invoiceId: string; pdfBuffer: Buffer }> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return { valid: false, statusCode: 400, message: 'Invalid JSON request payload.' };
  }

  const record = body as Record<string, unknown>;
  const invoiceId = typeof record.invoiceId === 'string' ? record.invoiceId.trim() : '';
  if (!isValidReceiptInvoiceId(invoiceId)) {
    return {
      valid: false,
      statusCode: 400,
      message: 'Invoice ID must contain only letters, numbers, and hyphens.',
    };
  }

  if (typeof record.pdfBase64 !== 'string' || record.pdfBase64.trim().length === 0) {
    return { valid: false, statusCode: 400, message: 'PDF base64 content is required.' };
  }

  // Strip optional data URI prefix if sent accidentally, then validate base64 chars
  const cleanedBase64 = record.pdfBase64
    .trim()
    .replace(/^data:application\/pdf;base64,/i, '')
    .replace(/\s+/g, '');

  // Quick encoded-length guard before decoding (2MB raw ~= 2.79MB base64)
  if (cleanedBase64.length > Math.ceil((MAX_PDF_BYTES * 4) / 3) + 16) {
    return {
      valid: false,
      statusCode: 413,
      message: 'PDF receipt exceeds the 2 MB maximum size limit.',
    };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(cleanedBase64)) {
    return { valid: false, statusCode: 400, message: 'Invalid base64 PDF encoding.' };
  }

  const pdfBuffer = Buffer.from(cleanedBase64, 'base64');
  if (pdfBuffer.length < 8) {
    return { valid: false, statusCode: 400, message: 'Uploaded PDF file is empty or corrupt.' };
  }

  if (pdfBuffer.length > MAX_PDF_BYTES) {
    return {
      valid: false,
      statusCode: 413,
      message: 'PDF receipt exceeds the 2 MB maximum size limit.',
    };
  }

  // Verify %PDF- magic bytes
  if (pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
    return {
      valid: false,
      statusCode: 400,
      message: 'Uploaded file is not a valid PDF document.',
    };
  }

  return { valid: true, data: { invoiceId, pdfBuffer } };
}

export class ReceiptFileStore {
  private readonly baseDir: string;
  private readonly index = new Map<string, StoredReceiptRecord>();

  constructor(baseDir: string = path.join(os.tmpdir(), 'mallscan-receipts')) {
    this.baseDir = path.resolve(baseDir);
  }

  private getKey(invoiceId: string, token: string): string {
    return `${invoiceId}:${token}`;
  }

  private resolveSafePath(invoiceId: string, token: string): string | null {
    if (!isValidReceiptInvoiceId(invoiceId) || !isValidReceiptToken(token)) {
      return null;
    }
    const diskFilename = `${invoiceId}__${token}.pdf`;
    const resolved = path.resolve(this.baseDir, diskFilename);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      return null;
    }
    return resolved;
  }

  async savePdf(
    invoiceId: string,
    pdfBuffer: Buffer,
    now: number = Date.now()
  ): Promise<{ token: string; pdfPath: string; record: StoredReceiptRecord }> {
    if (!isValidReceiptInvoiceId(invoiceId)) {
      throw new Error('Invalid invoice ID.');
    }

    await fs.mkdir(this.baseDir, { recursive: true });
    await this.cleanupExpired(now);

    const token = crypto.randomBytes(16).toString('hex');
    const filePath = this.resolveSafePath(invoiceId, token);
    if (!filePath) {
      throw new Error('Unsafe receipt storage path rejected.');
    }

    await fs.writeFile(filePath, pdfBuffer);

    const record: StoredReceiptRecord = {
      invoiceId,
      token,
      filename: `${invoiceId}.pdf`,
      filePath,
      createdAt: now,
      sizeBytes: pdfBuffer.length,
    };
    this.index.set(this.getKey(invoiceId, token), record);

    // Prune oldest records if memory/disk count grows beyond cap
    if (this.index.size > MAX_STORED_RECEIPTS) {
      const oldestKey = this.index.keys().next().value;
      if (oldestKey) {
        const oldest = this.index.get(oldestKey);
        this.index.delete(oldestKey);
        if (oldest) {
          await fs.unlink(oldest.filePath).catch(() => undefined);
        }
      }
    }

    return {
      token,
      pdfPath: `/api/receipts/${invoiceId}/${token}.pdf`,
      record,
    };
  }

  async getPdf(
    invoiceId: string,
    token: string,
    now: number = Date.now()
  ): Promise<{ buffer: Buffer; filename: string } | null> {
    if (!isValidReceiptInvoiceId(invoiceId) || !isValidReceiptToken(token)) {
      return null;
    }

    const key = this.getKey(invoiceId, token);
    const record = this.index.get(key);
    if (!record) {
      return null;
    }

    if (now - record.createdAt > RECEIPT_TTL_MS) {
      this.index.delete(key);
      await fs.unlink(record.filePath).catch(() => undefined);
      return null;
    }

    // Double-check path confinement before reading disk
    const resolved = path.resolve(record.filePath);
    if (!resolved.startsWith(this.baseDir + path.sep)) {
      return null;
    }

    try {
      const buffer = await fs.readFile(resolved);
      if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return null;
      }
      return { buffer, filename: record.filename };
    } catch {
      this.index.delete(key);
      return null;
    }
  }

  async cleanupExpired(now: number = Date.now()): Promise<number> {
    let removed = 0;

    for (const [key, record] of this.index.entries()) {
      if (now - record.createdAt > RECEIPT_TTL_MS) {
        this.index.delete(key);
        await fs.unlink(record.filePath).catch(() => undefined);
        removed += 1;
      }
    }

    // Sweep stale files left on disk older than 7 days
    try {
      const entries = await fs.readdir(this.baseDir);
      for (const entry of entries) {
        if (!entry.endsWith('.pdf')) continue;
        const resolved = path.resolve(this.baseDir, entry);
        if (!resolved.startsWith(this.baseDir + path.sep)) continue;
        const stat = await fs.stat(resolved).catch(() => null);
        if (stat && now - stat.mtimeMs > RECEIPT_TTL_MS) {
          await fs.unlink(resolved).catch(() => undefined);
          removed += 1;
        }
      }
    } catch {
      // Directory may not exist yet; safe to ignore
    }

    return removed;
  }
}

export const receiptFileStore = new ReceiptFileStore();
