import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCsvImportPlan,
  generateCsvTemplateContent,
  parseInventoryCsv,
  serializeInventoryToCsv,
} from './csvInventoryService.ts';
import { createSeedProducts } from '../data/seedProducts.ts';

describe('csvInventoryService', () => {
  it('parses the generated sample CSV template with 3 valid rows and 0 errors', () => {
    const csv = generateCsvTemplateContent();
    const parsed = parseInventoryCsv(csv);

    assert.equal(parsed.errorRows.length, 0);
    assert.equal(parsed.validRows.length, 3);
    assert.equal(parsed.validRows[1].name, 'Haldiram Aloo Bhujia, Classic');
    assert.equal(parsed.validRows[1].gstRate, 12);
    assert.equal(parsed.validRows[2].stockQty, 15);
  });

  it('handles RFC-4180 quoted commas, escaped quotes, UTF-8 BOM, CRLF, and blank lines', () => {
    const csv = [
      '\uFEFFbarcode,name,brand,packSize,category,mrp,price,gstRate,stockQty',
      '',
      '8901111222233,"Britannia ""Good Day"", Cashew",Britannia,100g,Snacks & Biscuits,35,32,18%,20',
      '   ',
      'STORE-SKU-01,"Aashirvaad Shudh Chakki Atta, 5kg",ITC,5kg,Dairy & Staples,245,235,5,12',
    ].join('\r\n');

    const parsed = parseInventoryCsv(csv);
    assert.equal(parsed.errorRows.length, 0);
    assert.equal(parsed.validRows.length, 2);
    assert.equal(parsed.validRows[0].name, 'Britannia "Good Day", Cashew');
    assert.equal(parsed.validRows[0].gstRate, 18);
    assert.equal(parsed.validRows[1].barcode, 'STORE-SKU-01');
  });

  it('flags invalid rows with exact 1-based row numbers and detailed error reasons', () => {
    const csv = [
      'barcode,name,brand,packSize,category,mrp,price,gstRate,stockQty',
      '8901111222233,Valid Item,Brand,100g,Other,50,45,12,10',
      '123,,Brand,100g,Other,-10,abc,28,-2',
      '8901111222233,Duplicate Barcode Item,Brand,100g,Other,50,45,12,5',
    ].join('\n');

    const parsed = parseInventoryCsv(csv);
    assert.equal(parsed.validRows.length, 1);
    assert.equal(parsed.errorRows.length, 2);
    assert.equal(parsed.errorRows[0].rowNumber, 3);
    assert.ok(parsed.errorRows[0].reasons.length >= 5);
    assert.equal(parsed.errorRows[1].rowNumber, 4);
    assert.ok(parsed.errorRows[1].reasons[0].includes('Duplicate barcode'));
  });

  it('builds import plan correctly in both restock and replace modes', () => {
    const seeds = createSeedProducts();
    const parsed = parseInventoryCsv(generateCsvTemplateContent());
    const parleExisting = seeds[0];

    const restockPlan = buildCsvImportPlan(parsed.validRows, seeds, 'restock');
    assert.equal(restockPlan.updateCount, 1);
    assert.equal(restockPlan.newCount, 2);
    const updatedParleRestock = restockPlan.productsToUpsert.find(
      (p) => p.barcode === parleExisting.barcode
    );
    assert.equal(updatedParleRestock?.stockQty, parleExisting.stockQty + 24);

    const replacePlan = buildCsvImportPlan(parsed.validRows, seeds, 'replace');
    const updatedParleReplace = replacePlan.productsToUpsert.find(
      (p) => p.barcode === parleExisting.barcode
    );
    assert.equal(updatedParleReplace?.stockQty, 24);
  });

  it('round-trips serialized inventory cleanly and neutralizes CSV formula injection', () => {
    const seeds = createSeedProducts().slice(0, 2);
    const malicious = {
      ...seeds[0],
      name: '=HYPERLINK("http://evil.test","Click")',
    };
    const csv = serializeInventoryToCsv([malicious, seeds[1]]);
    assert.ok(csv.includes("'=HYPERLINK"));

    const reparsed = parseInventoryCsv(csv);
    assert.equal(reparsed.errorRows.length, 0);
    assert.equal(reparsed.validRows.length, 2);
  });
});
