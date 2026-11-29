import { Router, type Request, type Response } from 'express';
import {
  extractSupplierBillFromImage,
  GeminiServiceUnavailableError,
} from '../services/geminiVision.ts';
import { validateExtractSupplierBillRequest } from '../services/supplierBillUtils.ts';

export const extractSupplierBillRouter = Router();

extractSupplierBillRouter.post('/extract-supplier-bill', async (req: Request, res: Response) => {
  const validation = validateExtractSupplierBillRequest(req.body);
  if (!validation.ok) {
    res.status(400).json({
      success: false,
      error: validation.error,
    });
    return;
  }

  try {
    const data = await extractSupplierBillFromImage(validation.value);
    res.status(200).json({
      success: true,
      data,
    });
  } catch (error) {
    if (error instanceof GeminiServiceUnavailableError) {
      res.status(error.statusCode).json({
        success: false,
        error: error.message,
      });
      return;
    }

    res.status(503).json({
      success: false,
      error: 'AI purchase bill scanner encountered an unexpected error. Please retry or add rows manually.',
    });
  }
});
