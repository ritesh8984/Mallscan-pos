import { Router, type Request, type Response } from 'express';
import {
  extractProductFromImage,
  GeminiServiceUnavailableError,
} from '../services/geminiVision.ts';
import { validateExtractProductRequest } from '../services/productExtractionUtils.ts';

export const extractProductRouter = Router();

extractProductRouter.post('/extract-product', async (req: Request, res: Response) => {
  const validation = validateExtractProductRequest(req.body);
  if (!validation.ok) {
    res.status(400).json({
      success: false,
      error: validation.error,
    });
    return;
  }

  try {
    const data = await extractProductFromImage(validation.value);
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
      error: 'AI label extraction failed unexpectedly. Please enter product details manually.',
    });
  }
});
