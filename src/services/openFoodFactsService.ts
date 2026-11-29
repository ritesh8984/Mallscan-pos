import type { OpenFoodFactsProduct, ProductCategory } from '../types/pos';

const DEFAULT_TIMEOUT_MS = 4000;

export function mapOpenFoodFactsCategory(
  categoriesTags?: readonly string[]
): ProductCategory {
  if (!categoriesTags || categoriesTags.length === 0) {
    return 'Other';
  }

  const joined = categoriesTags.join(' ').toLowerCase();

  if (
    /biscuit|cookie|snack|chip|crisp|namkeen|noodle|instant-noodle|pasta|chocolate|candy|confection|wafer|cake/.test(
      joined
    )
  ) {
    return 'Snacks & Biscuits';
  }
  if (
    /beverage|drink|soda|cola|juice|tea|coffee|water|energy-drink|squash|syrup|milk-drink/.test(
      joined
    )
  ) {
    return 'Beverages';
  }
  if (
    /dairy|milk|butter|cheese|yogurt|curd|paneer|ghee|staple|flour|atta|rice|cereal|grain|lentil|dal|pulse|salt|sugar|spice|oil|condiment|grocery|bread|breakfast/.test(
      joined
    )
  ) {
    return 'Dairy & Staples';
  }
  if (
    /personal-care|soap|shampoo|toothpaste|oral|hygiene|cosmetic|skin|hair|lotion|cream|deodorant/.test(
      joined
    )
  ) {
    return 'Personal Care';
  }
  if (
    /household|detergent|cleaning|dish|laundry|cleaner|paper|kitchen|toilet/.test(
      joined
    )
  ) {
    return 'Household';
  }
  if (
    /supplement|vitamin|mineral|protein|calcium|health|dietary-supplement|ayurveda|nutrition/.test(
      joined
    )
  ) {
    return 'Health & Supplements';
  }
  if (/stationery|notebook|pen|pencil|office/.test(joined)) {
    return 'Stationery';
  }

  return 'Other';
}

function sanitizeImageUrl(url: unknown): string | undefined {
  if (typeof url !== 'string') {
    return undefined;
  }
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) {
    return undefined;
  }
  return trimmed;
}

export function parseOpenFoodFactsPayload(payload: unknown): OpenFoodFactsProduct | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  const root = payload as Record<string, unknown>;
  if (root.status === 0 || !root.product || typeof root.product !== 'object') {
    return null;
  }

  const prod = root.product as Record<string, unknown>;
  const rawName = typeof prod.product_name === 'string' ? prod.product_name.trim() : '';
  if (!rawName) {
    return null;
  }

  const rawBrand = typeof prod.brands === 'string' ? prod.brands.split(',')[0]?.trim() ?? '' : '';
  const rawQuantity = typeof prod.quantity === 'string' ? prod.quantity.trim() : '';
  const tags = Array.isArray(prod.categories_tags_en)
    ? prod.categories_tags_en.filter((t): t is string => typeof t === 'string')
    : [];

  return {
    name: rawName.slice(0, 120),
    brand: rawBrand.slice(0, 60),
    packSize: rawQuantity.slice(0, 40),
    category: mapOpenFoodFactsCategory(tags),
    imageUrl: sanitizeImageUrl(prod.image_front_small_url),
  };
}

export async function lookupOpenFoodFacts(
  barcode: string,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
): Promise<OpenFoodFactsProduct | null> {
  const trimmed = barcode.trim();
  if (!trimmed) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      trimmed
    )}.json?fields=product_name,brands,quantity,categories_tags_en,image_front_small_url`;

    const response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      return null;
    }

    const json: unknown = await response.json();
    return parseOpenFoodFactsPayload(json);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
