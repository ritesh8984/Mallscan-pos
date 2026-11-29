import { GoogleGenAI, Type } from '@google/genai';
import {
  sanitizeExtractedProductData,
  type ExtractedProductData,
  type ValidatedExtractRequest,
} from './productExtractionUtils.ts';
import {
  sanitizeSupplierBillData,
  type SupplierBillExtractionPayload,
  type ValidatedSupplierBillRequest,
} from './supplierBillUtils.ts';
import {
  sanitizeReadBarcodeResponse,
  type ReadBarcodeResult,
} from './barcodeReadUtils.ts';

const VISION_MODEL = 'gemini-3.5-flash-lite';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export class GeminiServiceUnavailableError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 503) {
    super(message);
    this.name = 'GeminiServiceUnavailableError';
    this.statusCode = statusCode;
  }
}

export async function extractProductFromImage(
  request: ValidatedExtractRequest
): Promise<ExtractedProductData> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new GeminiServiceUnavailableError(
      'AI label scanning is currently unavailable (GEMINI_API_KEY is not configured on the server). You can still enter the product details manually below.',
      503
    );
  }

  const barcodeContext = request.barcode
    ? `Scanned barcode on this item: ${request.barcode}.`
    : 'No barcode string was supplied.';

  const prompt = [
    'You are an expert Indian retail Point-of-Sale catalog assistant.',
    'Inspect this photo of the FRONT of a packaged Indian retail product (or its back MRP/nutrition label).',
    barcodeContext,
    'Extract accurate, crisp retail counter fields:',
    '1. name: Clear full retail product title suitable for a shop receipt, without unnecessarily repeating the brand if brand is captured separately (e.g., "Calcium + Vitamin D3", "Parle-G Gold Biscuits", "Taaza Toned Milk", "Aloo Bhujia").',
    '2. brand: Manufacturer or brand name prominently printed on the pack (e.g., "HK Vitals", "Amul", "Parle", "Tata", "Britannia", "ITC", "HUL"). Empty string if unreadable.',
    '3. packSize: Visible net weight, volume, or tablet/piece count (e.g., "60 Tablets", "250g", "500ml", "1kg", "30 Capsules"). Empty string if not visible.',
    '4. category: Map strictly to one of: "Snacks & Biscuits", "Beverages", "Dairy & Staples", "Personal Care", "Household", "Health & Supplements", "Stationery", "Other".',
    '5. mrp: Numeric INR price if printed on the photo ("MRP ₹", "M.R.P. Rs.", "Incl. of all taxes"). Return ONLY the numeric value (e.g., 499 or 40). If MRP is NOT printed on this side (very common on front-of-pack photos), return 0 — NEVER guess or invent a price.',
    '6. suggestedGstRate: Realistic Indian retail GST slab for this product type: strictly 0, 5, 12, or 18.',
    '7. confidence: "high" if product title and brand are clearly readable, "medium" if partially readable, "low" if blurry or unclear.',
    '8. notes: One brief helpful sentence explaining what was extracted (e.g., "Extracted from front pack. MRP not on front — enter price or snap back label." or "Extracted product details and MRP ₹499.").',
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: VISION_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: request.mimeType,
              data: request.imageBase64,
            },
          },
          {
            text: prompt,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            name: {
              type: Type.STRING,
              description: 'Clear retail product title without unnecessary brand repetition',
            },
            brand: {
              type: Type.STRING,
              description: 'Manufacturer or brand name',
            },
            packSize: {
              type: Type.STRING,
              description: 'Visible weight, volume, or tablet/piece count such as 60 Tablets, 250g, 500ml, 1kg',
            },
            category: {
              type: Type.STRING,
              enum: [
                'Snacks & Biscuits',
                'Beverages',
                'Dairy & Staples',
                'Personal Care',
                'Household',
                'Health & Supplements',
                'Stationery',
                'Other',
              ],
              description: 'Retail store category',
            },
            mrp: {
              type: Type.NUMBER,
              description: 'Numeric INR MRP if printed on the photo, else 0',
            },
            suggestedGstRate: {
              type: Type.INTEGER,
              description: 'Indian GST slab: 0, 5, 12, or 18',
            },
            confidence: {
              type: Type.STRING,
              enum: ['high', 'medium', 'low'],
              description: 'Extraction confidence level',
            },
            notes: {
              type: Type.STRING,
              description: 'Brief note on what was read or missing from the label',
            },
          },
          required: [
            'name',
            'brand',
            'packSize',
            'category',
            'mrp',
            'suggestedGstRate',
            'confidence',
            'notes',
          ],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new GeminiServiceUnavailableError(
        'Gemini Vision returned an empty response. Please try a clearer photo or enter details manually.',
        503
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new GeminiServiceUnavailableError(
        'Could not parse AI extraction output. Please try again or enter details manually.',
        503
      );
    }

    return sanitizeExtractedProductData(parsed);
  } catch (error) {
    if (error instanceof GeminiServiceUnavailableError) {
      throw error;
    }
    const errMsg = error instanceof Error ? error.message : String(error);
    if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets, or enter product details manually.',
        503
      );
    }
    if (/RESOURCE_EXHAUSTED|429/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'AI Vision quota limit reached momentarily. Please enter product details manually or retry shortly.',
        503
      );
    }
    throw new GeminiServiceUnavailableError(
      'Unable to read product label with Gemini Vision right now. Please enter the details manually below.',
      503
    );
  }
}

export async function extractSupplierBillFromImage(
  request: ValidatedSupplierBillRequest
): Promise<SupplierBillExtractionPayload> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new GeminiServiceUnavailableError(
      'AI Purchase Bill scanner is currently unavailable (GEMINI_API_KEY is not configured on the server). You can still add stock rows manually below.',
      503
    );
  }

  const prompt = [
    'You are an expert Indian retail back-office stock-inward (GRN) assistant.',
    'Inspect this photo of a wholesale supplier invoice, distributor purchase bill, or stock challan.',
    'Extract every product line item accurately for inventory onboarding:',
    '1. name: Clean retail product name without noisy invoice codes.',
    '2. brand: Brand name if visible or obvious from product name, else empty string.',
    '3. packSize: Weight/volume per retail unit (e.g., "250g", "500ml", "1kg", "70g"), else empty string.',
    '4. category: Strictly one of "Snacks & Biscuits", "Beverages", "Dairy & Staples", "Personal Care", "Household", "Health & Supplements", "Stationery", "Other".',
    '5. qty: Integer number of sellable retail units received (if a box/case shows e.g. "2 x 12 pcs" or "24 pcs", return 24). Default 1 if unclear.',
    '6. mrp: Retail MRP per unit in INR (numeric). Return 0 if not printed on invoice.',
    '7. sellingPrice: Retail selling price per unit in INR (usually equal to MRP unless clearly lower). If only MRP is printed, set sellingPrice = mrp. Never return wholesale landing cost as sellingPrice if MRP is visible.',
    '8. gstRate: Indian GST percentage slab for the line item — strictly 0, 5, 12, or 18 (sum CGST + SGST if printed separately, e.g., 9% + 9% = 18).',
    '9. notes: Brief 1-sentence summary of invoice readability or any rows that need shopkeeper review.',
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: VISION_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: request.mimeType,
              data: request.imageBase64,
            },
          },
          {
            text: prompt,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              description: 'List of retail products extracted from the supplier invoice',
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING },
                  brand: { type: Type.STRING },
                  packSize: { type: Type.STRING },
                  category: {
                    type: Type.STRING,
                    enum: [
                      'Snacks & Biscuits',
                      'Beverages',
                      'Dairy & Staples',
                      'Personal Care',
                      'Household',
                      'Health & Supplements',
                      'Stationery',
                      'Other',
                    ],
                  },
                  qty: { type: Type.INTEGER },
                  mrp: { type: Type.NUMBER },
                  sellingPrice: { type: Type.NUMBER },
                  gstRate: { type: Type.INTEGER },
                },
                required: [
                  'name',
                  'brand',
                  'packSize',
                  'category',
                  'qty',
                  'mrp',
                  'sellingPrice',
                  'gstRate',
                ],
              },
            },
            notes: {
              type: Type.STRING,
              description: 'Brief summary of what was read from the supplier bill',
            },
          },
          required: ['items', 'notes'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      throw new GeminiServiceUnavailableError(
        'Gemini Vision returned an empty response for this bill. Please try a clearer photo or add rows manually.',
        503
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new GeminiServiceUnavailableError(
        'Could not parse AI supplier bill output. Please retry with a sharper photo or add rows manually.',
        503
      );
    }

    return sanitizeSupplierBillData(parsed);
  } catch (error) {
    if (error instanceof GeminiServiceUnavailableError) {
      throw error;
    }
    const errMsg = error instanceof Error ? error.message : String(error);
    if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets, or add items manually.',
        503
      );
    }
    if (/RESOURCE_EXHAUSTED|429/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'AI Vision quota limit reached momentarily. Please retry shortly or add rows manually.',
        503
      );
    }
    throw new GeminiServiceUnavailableError(
      'Unable to extract items from this supplier invoice right now. Please retry or add rows manually.',
      503
    );
  }
}

export async function readBarcodeFromImage(
  request: ValidatedSupplierBillRequest
): Promise<ReadBarcodeResult> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new GeminiServiceUnavailableError(
      'AI barcode frame fallback is unavailable (GEMINI_API_KEY is not configured on the server). Try holding the barcode flatter or typing it manually.',
      503
    );
  }

  const prompt = [
    'You are a precision retail barcode reader.',
    'Inspect this camera frame or photo of a packaged product, bottle, or retail box.',
    'Locate the 1D retail barcode (EAN-13, EAN-8, UPC-A, UPC-E, Code 128, Code 39) and read the exact human-readable digits printed directly underneath the vertical barcode bars (for Indian retail products this is commonly a 13-digit number starting with 890).',
    'Return JSON `{ "barcode": "<exact digits or code without spaces>" }`.',
    'If no barcode or barcode digits are clearly readable, return `{ "barcode": null }` — NEVER guess or invent digits.',
  ].join('\n');

  try {
    const response = await ai.models.generateContent({
      model: VISION_MODEL,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: request.mimeType,
              data: request.imageBase64,
            },
          },
          {
            text: prompt,
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            barcode: {
              type: Type.STRING,
              nullable: true,
              description: 'Exact retail barcode digits/string with no spaces, or null if unreadable',
            },
          },
          required: ['barcode'],
        },
      },
    });

    const rawText = response.text?.trim();
    if (!rawText) {
      return { barcode: null };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return { barcode: null };
    }

    return sanitizeReadBarcodeResponse(parsed);
  } catch (error) {
    if (error instanceof GeminiServiceUnavailableError) {
      throw error;
    }
    const errMsg = error instanceof Error ? error.message : String(error);
    if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.',
        503
      );
    }
    if (/RESOURCE_EXHAUSTED|429/i.test(errMsg)) {
      throw new GeminiServiceUnavailableError(
        'AI Vision quota limit reached momentarily. Please retry shortly.',
        503
      );
    }
    throw new GeminiServiceUnavailableError(
      'Unable to read barcode from frame right now. Hold the barcode steady or type it manually.',
      503
    );
  }
}


