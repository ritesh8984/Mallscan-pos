import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterDocs,
  parseInline,
  parseMarkdown,
  sanitizeHref,
  slugifyHeading,
} from './markdownParser';

test('slugifyHeading produces clean URL-safe IDs', () => {
  assert.equal(slugifyHeading('1. Core Goals & MVP Scope'), '1-core-goals-mvp-scope');
  assert.equal(slugifyHeading('`POST /api/extract-product`'), 'post-apiextract-product');
});

test('sanitizeHref blocks unsafe protocols and keeps https/anchor links', () => {
  assert.equal(sanitizeHref('https://example.com'), 'https://example.com');
  assert.equal(sanitizeHref('#section-1'), '#section-1');
  assert.equal(sanitizeHref('javascript:alert(1)'), '#');
});

test('parseInline extracts bold, italic, code, and links accurately', () => {
  const nodes = parseInline('Use `html5-qrcode` with **1.2s `cooldown`** *mode* and [docs](https://example.com).');
  assert.deepEqual(
    nodes.map((n) => n.type),
    ['text', 'code', 'text', 'strong', 'text', 'em', 'text', 'link', 'text']
  );
  assert.equal(nodes[1].type === 'code' ? nodes[1].value : '', 'html5-qrcode');
  assert.ok(nodes[3].type === 'strong');
  assert.equal(nodes[3].children.length, 2);
  assert.equal(nodes[3].children[1].type === 'code' ? nodes[3].children[1].value : '', 'cooldown');
});

test('parseMarkdown extracts clean TOC headings, hard line breaks, tables, code blocks, and checklists', () => {
  const sample = [
    '# MallScan POS',
    '',
    '**Version:** 1.0  ',
    '**Locale:** India',
    '',
    '## `POST /api/extract-product`',
    'Fast billing in `₹`.',
    '',
    '| Mode | Target |',
    '| :--- | ---: |',
    '| Local | <50ms |',
    '',
    '```ts',
    'export const SCAN_COOLDOWN_MS = 1200;',
    '```',
    '',
    '- [x] Phase 0 complete',
    '- [ ] Phase 1 pending',
    '',
    '## `POST /api/extract-product`',
  ].join('\n');

  const parsed = parseMarkdown(sample);
  assert.equal(parsed.headings.length, 3);
  assert.equal(parsed.headings[1].text, 'POST /api/extract-product');
  assert.equal(parsed.headings[1].id, 'post-apiextract-product');
  assert.equal(parsed.headings[2].id, 'post-apiextract-product-1');

  const metaPara = parsed.blocks.find((b) => b.type === 'paragraph');
  assert.ok(metaPara && metaPara.type === 'paragraph');
  assert.ok(metaPara.children.some((c) => c.type === 'br'));

  const tableBlock = parsed.blocks.find((b) => b.type === 'table');
  assert.ok(tableBlock && tableBlock.type === 'table');
  assert.deepEqual(tableBlock.alignments, ['left', 'right']);
  assert.equal(tableBlock.rows.length, 1);

  const codeBlock = parsed.blocks.find((b) => b.type === 'code');
  assert.ok(codeBlock && codeBlock.type === 'code');
  assert.equal(codeBlock.language, 'ts');
  assert.equal(codeBlock.content, 'export const SCAN_COOLDOWN_MS = 1200;');

  const listBlock = parsed.blocks.find((b) => b.type === 'list');
  assert.ok(listBlock && listBlock.type === 'list');
  assert.equal(listBlock.items[0].checked, true);
  assert.equal(listBlock.items[1].checked, false);
});

test('filterDocs returns all docs on blank query and counts matches accurately', () => {
  const sampleDocs = [
    {
      id: 'prd',
      filename: 'PRD.md',
      title: 'Product Requirements',
      summary: 'Retail billing',
      content: 'Gemini Vision reads MRP labels via Gemini API.',
    },
    {
      id: 'design',
      filename: 'Design.md',
      title: 'UI Design',
      summary: 'Modern Retail Counter',
      content: 'Emerald and Indigo accents.',
    },
  ];

  assert.equal(filterDocs(sampleDocs, '').length, 2);

  const filtered = filterDocs(sampleDocs, 'gemini');
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].doc.id, 'prd');
  assert.equal(filtered[0].matchCount, 2);

  assert.equal(filterDocs(sampleDocs, 'nonexistent-xyz').length, 0);
});
