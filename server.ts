import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { extractProductRouter } from './server/routes/extractProduct.ts';
import { extractSupplierBillRouter } from './server/routes/extractSupplierBill.ts';
import { readBarcodeRouter } from './server/routes/readBarcode.ts';
import { sendBillRouter } from './server/routes/sendBill.ts';
import { receiptsRouter } from './server/routes/receipts.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      ok: true,
      service: 'mallscan-pos',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', extractProductRouter);
  app.use('/api', extractSupplierBillRouter);
  app.use('/api', readBarcodeRouter);
  app.use('/api', sendBillRouter);
  app.use('/api', receiptsRouter);

  // Return structured JSON for malformed JSON bodies or oversized uploads
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (!req.path.startsWith('/api')) {
      next(err);
      return;
    }
    const status =
      typeof err === 'object' &&
      err !== null &&
      'status' in err &&
      typeof (err as { status?: unknown }).status === 'number'
        ? (err as { status: number }).status
        : 400;

    if (status === 413) {
      res.status(413).json({
        success: false,
        error: 'Uploaded photo is too large (max 8 MB). Please choose a smaller image.',
      });
      return;
    }

    res.status(400).json({
      success: false,
      error: 'Invalid JSON request payload.',
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtml = path.resolve(distDir, 'index.html');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Application build not found.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`MallScan POS server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
