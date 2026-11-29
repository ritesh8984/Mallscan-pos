import type {
  ExtractedProductData,
  ExtractProductApiResponse,
  ExtractSupplierBillApiResponse,
  SupplierBillExtractionPayload,
} from '../types/pos';

export interface CompressedImageResult {
  base64: string;
  mimeType: string;
  previewUrl: string;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode selected image file.'));
    img.src = objectUrl;
  });
}

/**
 * Compresses a camera photo or uploaded label image on an offscreen canvas
 * to keep mobile uploads fast (< 400 KB typical JPEG) before calling /api/extract-product.
 */
export async function compressImageFile(
  file: File,
  maxWidth = 1024,
  quality = 0.78
): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, or WebP).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageElement(objectUrl);
    const naturalWidth = img.naturalWidth || img.width;
    const naturalHeight = img.naturalHeight || img.height;

    if (naturalWidth <= 0 || naturalHeight <= 0) {
      throw new Error('Selected image has invalid dimensions.');
    }

    const scale = naturalWidth > maxWidth ? maxWidth / naturalWidth : 1;
    const targetWidth = Math.max(1, Math.round(naturalWidth * scale));
    const targetHeight = Math.max(1, Math.round(naturalHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser canvas is unavailable for image compression.');
    }

    // Paint clean white backdrop before drawing so transparent PNG labels remain legible in JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const mimeType = 'image/jpeg';
    const clampedQuality = Math.min(0.95, Math.max(0.4, quality));
    const dataUrl = canvas.toDataURL(mimeType, clampedQuality);

    const commaIndex = dataUrl.indexOf(',');
    if (commaIndex === -1) {
      throw new Error('Failed to encode compressed image.');
    }

    const base64 = dataUrl.slice(commaIndex + 1);
    return {
      base64,
      mimeType,
      previewUrl: dataUrl,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export type ExtractLabelResult =
  | { ok: true; data: ExtractedProductData }
  | { ok: false; error: string };

/**
 * Sends a compressed product label photo to our server-side Gemini Vision endpoint.
 * Never touches API keys on the client.
 */
export async function extractProductFromLabelImage(
  barcode: string,
  compressed: Pick<CompressedImageResult, 'base64' | 'mimeType'>,
  timeoutMs = 25000
): Promise<ExtractLabelResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch('/api/extract-product', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        barcode: barcode.trim(),
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
      }),
      signal: controller.signal,
    });

    let payload: ExtractProductApiResponse | null = null;
    try {
      payload = (await response.json()) as ExtractProductApiResponse;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.success || !payload.data) {
      return {
        ok: false,
        error:
          payload?.error ||
          'AI label reader is unavailable right now. Please verify or enter product details manually.',
      };
    }

    return {
      ok: true,
      data: payload.data,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'AI extraction timed out. Please try a closer photo or enter details manually.',
      };
    }
    return {
      ok: false,
      error:
        'Could not reach the AI label extraction server. Check connection or enter details manually.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export type ExtractSupplierBillResult =
  | { ok: true; data: SupplierBillExtractionPayload }
  | { ok: false; error: string };

/**
 * Sends a compressed supplier/wholesale invoice photo to our server-side Gemini Vision endpoint.
 * Never touches API keys on the client.
 */
export async function extractSupplierBillFromImage(
  compressed: Pick<CompressedImageResult, 'base64' | 'mimeType'>,
  timeoutMs = 35000
): Promise<ExtractSupplierBillResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch('/api/extract-supplier-bill', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
      }),
      signal: controller.signal,
    });

    let payload: ExtractSupplierBillApiResponse | null = null;
    try {
      payload = (await response.json()) as ExtractSupplierBillApiResponse;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.success || !payload.data) {
      return {
        ok: false,
        error:
          payload?.error ||
          'AI supplier bill reader is unavailable right now. You can add items manually below.',
      };
    }

    return {
      ok: true,
      data: payload.data,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'AI supplier bill extraction timed out. Please try a sharper photo or add rows manually.',
      };
    }
    return {
      ok: false,
      error:
        'Could not reach the AI supplier bill server. Check connection or add rows manually.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

export type ReadBarcodeFrameResult =
  | { ok: true; barcode: string | null }
  | { ok: false; error: string };

/**
 * Fallback barcode reader for compressed virtual-webcam frames or curved/glare bottles.
 * Sends a compressed JPEG frame to server-side POST /api/read-barcode (Gemini Vision).
 */
export async function readBarcodeFromFrameImage(
  compressed: Pick<CompressedImageResult, 'base64' | 'mimeType'>,
  timeoutMs = 18000
): Promise<ReadBarcodeFrameResult> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch('/api/read-barcode', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        imageBase64: compressed.base64,
        mimeType: compressed.mimeType,
      }),
      signal: controller.signal,
    });

    let payload: { barcode?: string | null; error?: string } | null = null;
    try {
      payload = (await response.json()) as { barcode?: string | null; error?: string };
    } catch {
      payload = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        error:
          payload?.error ||
          'AI barcode reader is unavailable right now. Hold the barcode steadier or type it manually.',
      };
    }

    return {
      ok: true,
      barcode: typeof payload?.barcode === 'string' && payload.barcode.trim() ? payload.barcode.trim() : null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        error: 'Barcode frame read timed out. Try again with better lighting or type the barcode.',
      };
    }
    return {
      ok: false,
      error: 'Could not reach the barcode reader endpoint.',
    };
  } finally {
    window.clearTimeout(timer);
  }
}

