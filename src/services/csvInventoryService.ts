import {
  GST_SLABS,
  PRODUCT_CATEGORIES,
  type CsvImportMode,
  type CsvParsedProductRow,
  type CsvParseResult,
  type CsvRowError,
  type GstSlab,
  type Product,
  type ProductCategory,
} from '../types/pos';
import { makeValidEan13 } from './barcodeUtils';

export const CSV_HEADERS = [
  'barcode',
  'name',
  'brand',
  'packSize',
  'category',
  'mrp',
  'price',
  'gstRate',
  'stockQty',
] as const;

const HEADER_ALIASES: Record<string, (typeof CSV_HEADERS)[number]> = {
  barcode: 'barcode',
  ean: 'barcode',
  sku: 'barcode',
  code: 'barcode',
  name: 'name',
  productname: 'name',
  title: 'name',
  item: 'name',
  brand: 'brand',
  packsize: 'packSize',
  pack: 'packSize',
  size: 'packSize',
  weight: 'packSize',
  category: 'category',
  mrp: 'mrp',
  price: 'price',
  sellingprice: 'price',
  rate: 'price',
  gstrate: 'gstRate',
  gst: 'gstRate',
  tax: 'gstRate',
  stockqty: 'stockQty',
  stock: 'stockQty',
  qty: 'stockQty',
  quantity: 'stockQty',
};

const VALID_BARCODE_PATTERN = /^[A-Za-z0-9\-_.]{6,24}$/;

function normalizeHeaderKey(raw: string): string {
  return raw.replace(/[\s_\-()%.]/g, '').toLowerCase();
}

function escapeCsvCell(value: string | number, neutralizeFormula = true): string {
  let str = String(value ?? '');
  if (
    neutralizeFormula &&
    typeof value === 'string' &&
    /^[=+\-@\t\r]/.test(str)
  ) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function coerceCategory(raw: string): ProductCategory {
  const trimmed = raw.trim();
  if (!trimmed) {
    return 'Other';
  }
  const exact = PRODUCT_CATEGORIES.find(
    (cat) => cat.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) {
    return exact;
  }
  const lower = trimmed.toLowerCase();
  if (/snack|biscuit|chip|namkeen|noodle|chocolate/.test(lower)) {
    return 'Snacks & Biscuits';
  }
  if (/beverag|drink|juice|cola|soda|tea|coffee|water/.test(lower)) {
    return 'Beverages';
  }
  if (/dairy|milk|butter|cheese|staple|atta|dal|rice|oil|spice|grocery/.test(lower)) {
    return 'Dairy & Staples';
  }
  if (/personal|soap|shampoo|toothpaste|cream|care/.test(lower)) {
    return 'Personal Care';
  }
  if (/household|detergent|clean|dish|home/.test(lower)) {
    return 'Household';
  }
  if (/health|supplement|vitamin|calcium|protein|tablet|capsule|wellness|nutrition/.test(lower)) {
    return 'Health & Supplements';
  }
  if (/stationery|stationary|pen|pencil|notebook|marker|stapler|office|school/.test(lower)) {
    return 'Stationery';
  }
  return 'Other';
}

function parseGstSlab(raw: string): GstSlab | null {
  const cleaned = raw.trim().replace(/%$/, '').trim();
  if (!cleaned) {
    return null;
  }
  const num = Number(cleaned);
  if (GST_SLABS.includes(num as GstSlab)) {
    return num as GstSlab;
  }
  return null;
}

/**
 * RFC-4180 compliant CSV parser handling quoted commas, escaped quotes (""),
 * UTF-8 BOM, CRLF/LF line endings, and empty lines.
 * Returns each non-blank record alongside its 1-based physical line number.
 */
export function parseCsvRecords(
  csvText: string
): Array<{ rowNumber: number; fields: string[] }> {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const records: Array<{ rowNumber: number; fields: string[] }> = [];

  let currentFields: string[] = [];
  let currentValue = '';
  let inQuotes = false;
  let lineNumber = 1;
  let recordStartLine = 1;

  const commitRecord = () => {
    currentFields.push(currentValue.trim());
    const hasContent = currentFields.some((cell) => cell.length > 0);
    if (hasContent) {
      records.push({ rowNumber: recordStartLine, fields: currentFields });
    }
    currentFields = [];
    currentValue = '';
  };

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];

    if (inQuotes) {
      if (ch === '"') {
        const next = cleanText[i + 1];
        if (next === '"') {
          currentValue += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') {
          lineNumber += 1;
        }
        currentValue += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (currentValue.trim().length === 0) {
        currentValue = '';
        inQuotes = true;
      } else {
        currentValue += ch;
      }
      continue;
    }

    if (ch === ',') {
      currentFields.push(currentValue.trim());
      currentValue = '';
      continue;
    }

    if (ch === '\r') {
      if (cleanText[i + 1] === '\n') {
        i += 1;
      }
      commitRecord();
      lineNumber += 1;
      recordStartLine = lineNumber;
      continue;
    }

    if (ch === '\n') {
      commitRecord();
      lineNumber += 1;
      recordStartLine = lineNumber;
      continue;
    }

    currentValue += ch;
  }

  if (currentValue.length > 0 || currentFields.length > 0) {
    commitRecord();
  }

  return records;
}

/**
 * Parses and validates an Indian retail inventory CSV string.
 */
export function parseInventoryCsv(csvText: string): CsvParseResult {
  const records = parseCsvRecords(csvText);
  if (records.length === 0) {
    return {
      validRows: [],
      errorRows: [
        {
          rowNumber: 1,
          barcode: '',
          name: '',
          reasons: ['CSV file is empty.'],
        },
      ],
      totalDataRows: 0,
    };
  }

  const headerRecord = records[0];
  const columnMap = new Map<(typeof CSV_HEADERS)[number], number>();
  headerRecord.fields.forEach((rawHeader, index) => {
    const canonical = HEADER_ALIASES[normalizeHeaderKey(rawHeader)];
    if (canonical && !columnMap.has(canonical)) {
      columnMap.set(canonical, index);
    }
  });

  const requiredColumns: ReadonlyArray<(typeof CSV_HEADERS)[number]> = [
    'barcode',
    'name',
    'mrp',
    'price',
    'gstRate',
    'stockQty',
  ];
  const missingColumns = requiredColumns.filter((col) => !columnMap.has(col));
  if (missingColumns.length > 0) {
    return {
      validRows: [],
      errorRows: [
        {
          rowNumber: headerRecord.rowNumber,
          barcode: '',
          name: '',
          reasons: [
            `Missing required CSV header column(s): ${missingColumns.join(', ')}. Expected headers: ${CSV_HEADERS.join(',')}.`,
          ],
        },
      ],
      totalDataRows: Math.max(0, records.length - 1),
    };
  }

  const validRows: CsvParsedProductRow[] = [];
  const errorRows: CsvRowError[] = [];
  const seenBarcodes = new Map<string, number>();

  const getCell = (fields: string[], key: (typeof CSV_HEADERS)[number]): string => {
    const idx = columnMap.get(key);
    if (idx === undefined) return '';
    return (fields[idx] ?? '').trim();
  };

  for (let i = 1; i < records.length; i += 1) {
    const { rowNumber, fields } = records[i];
    const barcode = getCell(fields, 'barcode');
    const name = getCell(fields, 'name');
    const brand = getCell(fields, 'brand');
    const packSize = getCell(fields, 'packSize');
    const categoryRaw = getCell(fields, 'category');
    const mrpRaw = getCell(fields, 'mrp');
    const priceRaw = getCell(fields, 'price');
    const gstRaw = getCell(fields, 'gstRate');
    const stockRaw = getCell(fields, 'stockQty');

    const reasons: string[] = [];

    if (!barcode) {
      reasons.push('Barcode is required');
    } else if (!VALID_BARCODE_PATTERN.test(barcode)) {
      reasons.push('Barcode must be 6–24 alphanumeric/EAN characters without spaces');
    } else if (seenBarcodes.has(barcode)) {
      reasons.push(`Duplicate barcode in CSV (first seen on row ${seenBarcodes.get(barcode)})`);
    }

    if (!name) {
      reasons.push('Product name is required');
    }

    const mrp = mrpRaw === '' ? NaN : Number(mrpRaw);
    if (!Number.isFinite(mrp) || mrp < 0 || mrp > 999999) {
      reasons.push('MRP must be a non-negative number');
    }

    const price = priceRaw === '' ? NaN : Number(priceRaw);
    if (!Number.isFinite(price) || price < 0 || price > 999999) {
      reasons.push('Selling price must be a non-negative number');
    }

    const gstRate = parseGstSlab(gstRaw);
    if (gstRate === null) {
      reasons.push('GST rate must be 0, 5, 12, or 18');
    }

    const stockQty = stockRaw === '' ? NaN : Number(stockRaw);
    if (
      !Number.isFinite(stockQty) ||
      stockQty < 0 ||
      !Number.isInteger(stockQty) ||
      stockQty > 1000000
    ) {
      reasons.push('Stock quantity must be a non-negative whole number');
    }

    if (reasons.length > 0 || gstRate === null) {
      errorRows.push({
        rowNumber,
        barcode,
        name,
        reasons,
      });
      continue;
    }

    seenBarcodes.set(barcode, rowNumber);
    validRows.push({
      rowNumber,
      barcode,
      name: name.slice(0, 120),
      brand: brand.slice(0, 60),
      packSize: packSize.slice(0, 40),
      category: coerceCategory(categoryRaw),
      mrp: Math.round(mrp * 100) / 100,
      price: Math.round(price * 100) / 100,
      gstRate,
      stockQty,
    });
  }

  return {
    validRows,
    errorRows,
    totalDataRows: records.length - 1,
  };
}

export interface CsvImportPlan {
  newCount: number;
  updateCount: number;
  totalUnitsAddedOrSet: number;
  productsToUpsert: Product[];
}

export function buildCsvImportPlan(
  validRows: readonly CsvParsedProductRow[],
  existingProducts: readonly Product[],
  mode: CsvImportMode,
  nowIso = new Date().toISOString()
): CsvImportPlan {
  const existingMap = new Map<string, Product>();
  for (const product of existingProducts) {
    existingMap.set(product.barcode, product);
  }

  let newCount = 0;
  let updateCount = 0;
  let totalUnitsAddedOrSet = 0;
  const productsToUpsert: Product[] = [];

  for (const row of validRows) {
    const existing = existingMap.get(row.barcode);
    if (existing) {
      updateCount += 1;
      const nextStockQty =
        mode === 'restock' ? existing.stockQty + row.stockQty : row.stockQty;
      totalUnitsAddedOrSet += row.stockQty;
      productsToUpsert.push({
        barcode: row.barcode,
        name: row.name,
        brand: row.brand || existing.brand,
        packSize: row.packSize || existing.packSize,
        category: row.category || existing.category,
        mrp: row.mrp,
        price: row.price,
        gstRate: row.gstRate,
        stockQty: nextStockQty,
        lowStockThreshold: existing.lowStockThreshold,
        updatedAt: nowIso,
      });
    } else {
      newCount += 1;
      totalUnitsAddedOrSet += row.stockQty;
      productsToUpsert.push({
        barcode: row.barcode,
        name: row.name,
        brand: row.brand,
        packSize: row.packSize,
        category: row.category,
        mrp: row.mrp,
        price: row.price,
        gstRate: row.gstRate,
        stockQty: row.stockQty,
        lowStockThreshold: 5,
        updatedAt: nowIso,
      });
    }
  }

  return {
    newCount,
    updateCount,
    totalUnitsAddedOrSet,
    productsToUpsert,
  };
}

/**
 * Generates the official downloadable sample CSV template with 3 Indian retail example rows
 * (including 1 existing seeded SKU for restock testing and 2 new SKUs, one with a quoted comma).
 */
export function generateCsvTemplateContent(): string {
  const sampleRows: ReadonlyArray<ReadonlyArray<string | number>> = [
    [
      makeValidEan13('890171911001'),
      'Parle-G Gold Biscuits',
      'Parle',
      '250g',
      'Snacks & Biscuits',
      25,
      25,
      18,
      24,
    ],
    [
      makeValidEan13('890406320015'),
      'Haldiram Aloo Bhujia, Classic',
      'Haldiram',
      '200g',
      'Snacks & Biscuits',
      55,
      52,
      12,
      30,
    ],
    [
      makeValidEan13('890404390105'),
      'Tata Sampann Unpolished Toor Dal',
      'Tata Sampann',
      '1kg',
      'Dairy & Staples',
      185,
      175,
      5,
      15,
    ],
  ];

  const lines = [
    CSV_HEADERS.join(','),
    ...sampleRows.map((row) => row.map((cell) => escapeCsvCell(cell, false)).join(',')),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

export function serializeInventoryToCsv(products: readonly Product[]): string {
  const lines = [
    CSV_HEADERS.join(','),
    ...products.map((product) =>
      [
        escapeCsvCell(product.barcode, true),
        escapeCsvCell(product.name, true),
        escapeCsvCell(product.brand, true),
        escapeCsvCell(product.packSize, true),
        escapeCsvCell(product.category, true),
        escapeCsvCell(product.mrp, false),
        escapeCsvCell(product.price, false),
        escapeCsvCell(product.gstRate, false),
        escapeCsvCell(product.stockQty, false),
      ].join(',')
    ),
  ];
  return `${lines.join('\r\n')}\r\n`;
}

function triggerCsvDownload(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function downloadCsvTemplate(): void {
  triggerCsvDownload('mallscan-inventory-template.csv', generateCsvTemplateContent());
}

export function exportInventoryToCsv(products: readonly Product[]): void {
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerCsvDownload(
    `mallscan-inventory-${dateStamp}.csv`,
    serializeInventoryToCsv(products)
  );
}
