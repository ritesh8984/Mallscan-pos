import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAiExtractionToDraft,
  applyBackLabelMrpToDraft,
  buildProductFromWizardDraft,
  createDraftFromProduct,
  createEmptyWizardDraft,
  validateWizardDraft,
} from './stockInwardWizardLogic';
import type { ExtractedProductData, Product } from '../types/pos';

test('createEmptyWizardDraft sets barcode, default stockQty 10, and manual origin', () => {
  const draft = createEmptyWizardDraft('  8906116953426  ');
  assert.equal(draft.barcode, '8906116953426');
  assert.equal(draft.stockQty, '10');
  assert.equal(draft.origin, 'manual');
  assert.equal(draft.aiNeedsMrpEntry, false);
});

test('applyAiExtractionToDraft pre-fills MRP & Selling Price when MRP > 0', () => {
  const draft = createEmptyWizardDraft('8901719110016');
  const extracted: ExtractedProductData = {
    name: 'Parle-G Gold Biscuits',
    brand: 'Parle',
    packSize: '250g',
    category: 'Snacks & Biscuits',
    mrp: 25,
    suggestedGstRate: 18,
    confidence: 'high',
    notes: 'Extracted product details and MRP ₹25.',
  };

  const next = applyAiExtractionToDraft(draft, extracted);
  assert.equal(next.name, 'Parle-G Gold Biscuits');
  assert.equal(next.brand, 'Parle');
  assert.equal(next.packSize, '250g');
  assert.equal(next.category, 'Snacks & Biscuits');
  assert.equal(next.mrp, '25');
  assert.equal(next.price, '25');
  assert.equal(next.gstRate, 18);
  assert.equal(next.origin, 'ai');
  assert.equal(next.aiNeedsMrpEntry, false);
});

test('applyAiExtractionToDraft flags aiNeedsMrpEntry when front-of-pack photo has mrp === 0', () => {
  const draft = createEmptyWizardDraft('8906116953426');
  const extracted: ExtractedProductData = {
    name: 'Calcium + Vitamin D3',
    brand: 'HK Vitals',
    packSize: '60 Tablets',
    category: 'Health & Supplements',
    mrp: 0,
    suggestedGstRate: 18,
    confidence: 'high',
    notes: 'Extracted from front pack. MRP not on front — enter price or snap back label.',
  };

  const next = applyAiExtractionToDraft(draft, extracted);
  assert.equal(next.name, 'Calcium + Vitamin D3');
  assert.equal(next.brand, 'HK Vitals');
  assert.equal(next.packSize, '60 Tablets');
  assert.equal(next.category, 'Health & Supplements');
  assert.equal(next.mrp, '');
  assert.equal(next.price, '');
  assert.equal(next.aiNeedsMrpEntry, true);
});

test('applyBackLabelMrpToDraft updates only MRP & Selling Price while preserving reviewed fields', () => {
  const draft = applyAiExtractionToDraft(createEmptyWizardDraft('8906116953426'), {
    name: 'Calcium + Vitamin D3',
    brand: 'HK Vitals',
    packSize: '60 Tablets',
    category: 'Health & Supplements',
    mrp: 0,
    suggestedGstRate: 18,
    confidence: 'high',
    notes: 'Front pack read.',
  });

  const backScan: ExtractedProductData = {
    name: 'Different Nutrition Text',
    brand: 'Ignored Brand',
    packSize: '999g',
    category: 'Other',
    mrp: 499,
    suggestedGstRate: 5,
    confidence: 'medium',
    notes: 'MRP ₹499 read from back.',
  };

  const merged = applyBackLabelMrpToDraft(draft, backScan);
  assert.equal(merged.foundMrp, true);
  assert.equal(merged.draft.name, 'Calcium + Vitamin D3');
  assert.equal(merged.draft.brand, 'HK Vitals');
  assert.equal(merged.draft.packSize, '60 Tablets');
  assert.equal(merged.draft.category, 'Health & Supplements');
  assert.equal(merged.draft.gstRate, 18);
  assert.equal(merged.draft.mrp, '499');
  assert.equal(merged.draft.price, '499');
  assert.equal(merged.draft.aiNeedsMrpEntry, false);
});

test('validateWizardDraft catches missing name, invalid price, negative MRP, and fractional stock', () => {
  const invalid = {
    ...createEmptyWizardDraft('8906116953426'),
    name: 'A',
    mrp: '-10',
    price: '',
    stockQty: '2.5',
  };

  const errors = validateWizardDraft(invalid);
  assert.ok(errors.name);
  assert.ok(errors.mrp);
  assert.ok(errors.price);
  assert.ok(errors.stockQty);
});

test('buildProductFromWizardDraft defaults blank MRP to selling price and preserves existing edits', () => {
  const draft = {
    ...createEmptyWizardDraft('8906116953426'),
    name: 'Classmate Spiral Notebook',
    brand: 'ITC',
    packSize: '180 Pages',
    category: 'Stationery' as const,
    mrp: '',
    price: '75.5',
    stockQty: '24',
    gstRate: 12 as const,
  };

  assert.deepEqual(validateWizardDraft(draft), {});
  const product = buildProductFromWizardDraft(draft, '2026-11-29T10:00:00.000Z');
  assert.equal(product.barcode, '8906116953426');
  assert.equal(product.category, 'Stationery');
  assert.equal(product.mrp, 75.5);
  assert.equal(product.price, 75.5);
  assert.equal(product.stockQty, 24);
  assert.equal(product.gstRate, 12);

  const existing: Product = { ...product, stockQty: 40, lowStockThreshold: 8 };
  const editDraft = createDraftFromProduct(existing);
  assert.equal(editDraft.origin, 'existing');
  assert.equal(editDraft.stockQty, '40');
  assert.equal(editDraft.lowStockThreshold, 8);
});
