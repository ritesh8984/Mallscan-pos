import test from 'node:test';
import assert from 'node:assert/strict';
import {
  lookupOpenFoodFacts,
  mapOpenFoodFactsCategory,
  parseOpenFoodFactsPayload,
} from './openFoodFactsService';

test('mapOpenFoodFactsCategory maps tags cleanly to MallScan retail categories', () => {
  assert.equal(mapOpenFoodFactsCategory(['en:snacks', 'en:biscuits']), 'Snacks & Biscuits');
  assert.equal(mapOpenFoodFactsCategory(['en:beverages', 'en:fruit-juices']), 'Beverages');
  assert.equal(mapOpenFoodFactsCategory(['en:dairies', 'en:butters']), 'Dairy & Staples');
  assert.equal(mapOpenFoodFactsCategory(['en:personal-care', 'en:soaps']), 'Personal Care');
  assert.equal(mapOpenFoodFactsCategory(['en:household-cleaning']), 'Household');
  assert.equal(mapOpenFoodFactsCategory([]), 'Other');
});

test('parseOpenFoodFactsPayload extracts product fields and ignores missing product names', () => {
  const valid = parseOpenFoodFactsPayload({
    status: 1,
    product: {
      product_name: 'Britannia Good Day Cashew Cookies',
      brands: 'Britannia, Britannia Industries',
      quantity: '200 g',
      categories_tags_en: ['en:snacks', 'en:sweet-snacks', 'en:biscuits-and-cakes'],
      image_front_small_url: 'https://images.openfoodfacts.org/sample.jpg',
    },
  });

  assert.ok(valid);
  assert.equal(valid.name, 'Britannia Good Day Cashew Cookies');
  assert.equal(valid.brand, 'Britannia');
  assert.equal(valid.packSize, '200 g');
  assert.equal(valid.category, 'Snacks & Biscuits');
  assert.equal(valid.imageUrl, 'https://images.openfoodfacts.org/sample.jpg');

  // Rejects unsafe non-https URLs
  const unsafeImg = parseOpenFoodFactsPayload({
    status: 1,
    product: {
      product_name: 'Test Item',
      image_front_small_url: 'javascript:alert(1)',
    },
  });
  assert.ok(unsafeImg);
  assert.equal(unsafeImg.imageUrl, undefined);

  // Returns null on missing name or status 0
  assert.equal(parseOpenFoodFactsPayload({ status: 0 }), null);
  assert.equal(parseOpenFoodFactsPayload({ status: 1, product: { product_name: '   ' } }), null);
});

test('lookupOpenFoodFacts handles 200 match, 404 miss, network error, and timeout gracefully', async () => {
  const mockSuccess: typeof fetch = async () =>
    new Response(
      JSON.stringify({
        status: 1,
        product: {
          product_name: 'Tata Tea Gold',
          brands: 'Tata',
          quantity: '500g',
          categories_tags_en: ['en:beverages', 'en:teas'],
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  const found = await lookupOpenFoodFacts('8901052000012', mockSuccess, 1000);
  assert.ok(found);
  assert.equal(found.name, 'Tata Tea Gold');
  assert.equal(found.category, 'Beverages');

  const mock404: typeof fetch = async () => new Response('{}', { status: 404 });
  assert.equal(await lookupOpenFoodFacts('8909999999995', mock404, 1000), null);

  const mockError: typeof fetch = async () => {
    throw new Error('Network offline');
  };
  assert.equal(await lookupOpenFoodFacts('8909999999995', mockError, 1000), null);

  // Slow response gets aborted cleanly within timeoutMs
  const mockSlow: typeof fetch = async (_url, init) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('Aborted', 'AbortError'));
      });
    });
  const timedOut = await lookupOpenFoodFacts('8909999999995', mockSlow, 40);
  assert.equal(timedOut, null);
});
