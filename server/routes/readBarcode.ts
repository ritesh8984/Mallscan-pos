import { Router, type Request, type Response } from 'express';
import {
  GeminiServiceUnavailableError,
  readBarcodeFromImage,
} from '../services/geminiVision.ts';
import { validateReadBarcodeRequest } from '../services/barcodeReadUtils.ts';

export const readBarcodeRouter = Router();

readBarcodeRouter.post('/read-barcode', async (req: Request, res: Response) => {
  const validation = validateReadBarcodeRequest(req.body);
  if (!validation.ok) {
    res.status(400).json({
      barcode: null,
      error: validation.error,
    });
    return;
  }

  try {
    const result = await readBarcodeFromImage(validation.value);
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof GeminiServiceUnavailableError) {
      res.status(error.statusCode).json({
        barcode: null,
        error: error.message,
      });
      return;
    }

    res.status(503).json({
      barcode: null,
      error: 'AI barcode reader is temporarily unavailable. Try moving closer or typing the barcode manually.',
    });
  }
});
