export interface TocHeading {
  id: string;
  level: 1 | 2 | 3 | 4;
  text: string;
}

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'strong'; children: InlineNode[] }
  | { type: 'em'; value: string }
  | { type: 'code'; value: string }
  | { type: 'link'; label: string; href: string }
  | { type: 'br' };

export interface ListItemNode {
  checked?: boolean;
  children: InlineNode[];
}

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; id: string; text: string; children: InlineNode[] }
  | { type: 'paragraph'; children: InlineNode[] }
  | { type: 'hr' }
  | { type: 'blockquote'; children: InlineNode[][] }
  | { type: 'code'; language: string; content: string }
  | { type: 'list'; ordered: boolean; items: ListItemNode[] }
  | { type: 'table'; headers: InlineNode[][]; alignments: Array<'left' | 'center' | 'right'>; rows: InlineNode[][][] };

export interface ParsedDocument {
  blocks: MarkdownBlock[];
  headings: TocHeading[];
}

export function stripInlineSyntax(text: string): string {
  return text
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

export function slugifyHeading(text: string): string {
  const cleaned = stripInlineSyntax(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  return cleaned || 'section';
}

export function sanitizeHref(rawHref: string): string {
  const trimmed = rawHref.trim();
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('#') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  return '#';
}

function parseCodeOnly(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const codeRegex = /`([^`]+)`/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = codeRegex.exec(text);
  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    nodes.push({ type: 'code', value: match[1] });
    lastIndex = match.index + match[0].length;
    match = codeRegex.exec(text);
  }
  if (lastIndex < text.length) {
    nodes.push({ type: 'text', value: text.slice(lastIndex) });
  }
  return nodes.length > 0 ? nodes : [{ type: 'text', value: text }];
}

export function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = tokenRegex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', value: text.slice(lastIndex, match.index) });
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push({ type: 'code', value: token.slice(1, -1) });
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push({ type: 'strong', children: parseCodeOnly(token.slice(2, -2)) });
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push({ type: 'em', value: token.slice(1, -1) });
    } else if (token.startsWith('[')) {
      const splitIdx = token.indexOf('](');
      if (splitIdx !== -1) {
        const label = token.slice(1, splitIdx);
        const href = sanitizeHref(token.slice(splitIdx + 2, -1));
        nodes.push({ type: 'link', label, href });
      } else {
        nodes.push({ type: 'text', value: token });
      }
    }
    lastIndex = match.index + token.length;
    match = tokenRegex.exec(text);
  }

  if (lastIndex < text.length) {
    nodes.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return nodes.length > 0 ? nodes : [{ type: 'text', value: text }];
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) {
    return false;
  }
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function parseTableAlignments(line: string): Array<'left' | 'center' | 'right'> {
  return splitTableRow(line).map((cell) => {
    const startsColon = cell.startsWith(':');
    const endsColon = cell.endsWith(':');
    if (startsColon && endsColon) {
      return 'center';
    }
    if (endsColon) {
      return 'right';
    }
    return 'left';
  });
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^#{1,4}\s+/.test(trimmed)) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^([-*_])\1{2,}$/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^\s*[-*]\s+/.test(line)) return true;
  if (/^\s*\d+\.\s+/.test(line)) return true;
  if (trimmed.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) {
    return true;
  }
  return false;
}

export function parseMarkdown(markdown: string): ParsedDocument {
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  const headings: TocHeading[] = [];
  const slugCounts = new Map<string, number>();

  const uniqueSlug = (rawText: string): string => {
    const base = slugifyHeading(rawText);
    const current = slugCounts.get(base) ?? 0;
    slugCounts.set(base, current + 1);
    return current === 0 ? base : `${base}-${current}`;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const language = trimmed.slice(3).trim() || 'text';
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length && lines[i].trim().startsWith('```')) {
        i += 1;
      }
      blocks.push({
        type: 'code',
        language,
        content: codeLines.join('\n'),
      });
      continue;
    }

    // Horizontal rule
    if (/^([-*_])\1{2,}$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Headings (H1–H4)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const rawText = headingMatch[2].trim();
      const plainText = stripInlineSyntax(rawText);
      const id = uniqueSlug(rawText);
      headings.push({ id, level, text: plainText });
      blocks.push({
        type: 'heading',
        level,
        id,
        text: plainText,
        children: parseInline(rawText),
      });
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed).map((cell) => parseInline(cell));
      const alignments = parseTableAlignments(lines[i + 1]);
      const rows: InlineNode[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) {
        const rowCells = splitTableRow(lines[i]).map((cell) => parseInline(cell));
        rows.push(rowCells);
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers,
        alignments,
        rows,
      });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: InlineNode[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        const content = lines[i].trim().replace(/^>\s?/, '');
        if (content.length > 0) {
          quoteLines.push(parseInline(content));
        }
        i += 1;
      }
      blocks.push({ type: 'blockquote', children: quoteLines });
      continue;
    }

    // Unordered or Task List
    if (/^\s*[-*]\s+/.test(line)) {
      const items: ListItemNode[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*[-*]\s+/, '');
        const taskMatch = /^\[( |x|X)\]\s+(.+)$/.exec(rawItem);
        if (taskMatch) {
          items.push({
            checked: taskMatch[1].toLowerCase() === 'x',
            children: parseInline(taskMatch[2]),
          });
        } else {
          items.push({
            children: parseInline(rawItem),
          });
        }
        i += 1;
      }
      blocks.push({ type: 'list', ordered: false, items });
      continue;
    }

    // Ordered List
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: ListItemNode[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const rawItem = lines[i].replace(/^\s*\d+\.\s+/, '');
        items.push({ children: parseInline(rawItem) });
        i += 1;
      }
      blocks.push({ type: 'list', ordered: true, items });
      continue;
    }

    // Paragraph (join contiguous plain lines; preserve Markdown two-space hard line breaks)
    const rawParaLines: string[] = [];
    while (i < lines.length && !isBlockStart(lines, i)) {
      rawParaLines.push(lines[i]);
      i += 1;
    }
    if (rawParaLines.length > 0) {
      const paraChildren: InlineNode[] = [];
      rawParaLines.forEach((rawLine, lineIdx) => {
        const hasHardBreak = rawLine.endsWith('  ');
        const cleaned = rawLine.trim();
        paraChildren.push(...parseInline(cleaned));
        if (lineIdx < rawParaLines.length - 1) {
          if (hasHardBreak) {
            paraChildren.push({ type: 'br' });
          } else {
            paraChildren.push({ type: 'text', value: ' ' });
          }
        }
      });
      blocks.push({
        type: 'paragraph',
        children: paraChildren,
      });
    } else {
      i += 1;
    }
  }

  return { blocks, headings };
}

export interface SearchableDoc {
  id: string;
  filename: string;
  title: string;
  summary: string;
  content: string;
}

export interface DocSearchResult<T extends SearchableDoc> {
  doc: T;
  matchCount: number;
}

export function filterDocs<T extends SearchableDoc>(
  docs: readonly T[],
  query: string
): DocSearchResult<T>[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) {
    return docs.map((doc) => ({ doc, matchCount: 0 }));
  }

  const results: DocSearchResult<T>[] = [];
  for (const doc of docs) {
    const haystack = `${doc.filename}\n${doc.title}\n${doc.summary}\n${doc.content}`.toLowerCase();
    let count = 0;
    let searchFrom = 0;
    while (true) {
      const foundIdx = haystack.indexOf(normalizedQuery, searchFrom);
      if (foundIdx === -1) {
        break;
      }
      count += 1;
      searchFrom = foundIdx + normalizedQuery.length;
    }
    if (count > 0) {
      results.push({ doc, matchCount: count });
    }
  }

  return results;
}
