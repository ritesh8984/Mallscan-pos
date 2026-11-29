import { Router, type Request, type Response } from 'express';
import {
  isValidReceiptInvoiceId,
  isValidReceiptToken,
  receiptFileStore,
  validateReceiptUploadPayload,
} from '../services/receiptHostUtils.ts';

export const receiptsRouter = Router();

receiptsRouter.post('/receipts', async (req: Request, res: Response) => {
  try {
    const validated = validateReceiptUploadPayload(req.body);
    if (!validated.valid) {
      res.status(validated.statusCode).json({
        ok: false,
        error: validated.message,
      });
      return;
    }

    const { token, pdfPath } = await receiptFileStore.savePdf(
      validated.data.invoiceId,
      validated.data.pdfBuffer
    );

    res.status(200).json({
      ok: true,
      token,
      pdfPath,
    });
  } catch {
    res.status(500).json({
      ok: false,
      error: 'Unable to store hosted PDF receipt right now.',
    });
  }
});

receiptsRouter.get(
  '/receipts/:invoiceId/:tokenFile',
  async (req: Request, res: Response) => {
    try {
      const invoiceId = String(req.params.invoiceId ?? '');
      const tokenFile = String(req.params.tokenFile ?? '');

      if (!tokenFile.endsWith('.pdf')) {
        res.status(404).json({ ok: false, error: 'Receipt not found.' });
        return;
      }

      const token = tokenFile.slice(0, -4);
      if (!isValidReceiptInvoiceId(invoiceId) || !isValidReceiptToken(token)) {
        res.status(400).json({ ok: false, error: 'Invalid receipt link.' });
        return;
      }

      const stored = await receiptFileStore.getPdf(invoiceId, token);
      if (!stored) {
        res.status(404).json({
          ok: false,
          error: 'Receipt PDF not found or link has expired.',
        });
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${stored.filename}"`
      );
      res.status(200).send(stored.buffer);
    } catch {
      res.status(500).json({
        ok: false,
        error: 'Unable to retrieve receipt PDF.',
      });
    }
  }
);
