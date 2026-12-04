/**
 * Zero-dependency GitHub-Flavored Markdown AST parser for the in-app Knowledge Base reader.
 * Produces structured Angular-renderable blocks and inline tokens without using `innerHTML`.
 */

export type InlineToken =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'strong'; readonly text: string }
  | { readonly kind: 'em'; readonly text: string }
  | { readonly kind: 'code'; readonly text: string }
  | { readonly kind: 'del'; readonly text: string }
  | { readonly kind: 'link'; readonly label: string; readonly href: string };

export type MarkdownBlock =
  | { readonly kind: 'heading'; readonly id: string; readonly level: 1 | 2 | 3 | 4; readonly tokens: readonly InlineToken[] }
  | { readonly kind: 'paragraph'; readonly id: string; readonly tokens: readonly InlineToken[] }
  | { readonly kind: 'blockquote'; readonly id: string; readonly tokens: readonly InlineToken[] }
  | { readonly kind: 'list'; readonly id: string; readonly ordered: boolean; readonly items: readonly (readonly InlineToken[])[] }
  | {
      readonly kind: 'table';
      readonly id: string;
      readonly headers: readonly (readonly InlineToken[])[];
      readonly rows: readonly (readonly (readonly InlineToken[])[])[];
    }
  | { readonly kind: 'code'; readonly id: string; readonly language: string; readonly code: string }
  | { readonly kind: 'mermaid'; readonly id: string; readonly source: string }
  | { readonly kind: 'hr'; readonly id: string };

const SAFE_URL_PATTERN = /^(https?:\/\/|\/|#)/i;

const DOC_ORDER: readonly string[] = [
  'overview.md',
  'capabilities.md',
  'workflows.md',
  'data-and-concepts.md',
  'integrations.md',
  'constraints-and-gaps.md',
  'changelog.md',
];

const DOC_LABELS: Readonly<Record<string, string>> = {
  'overview.md': 'Overview',
  'capabilities.md': 'Capabilities',
  'workflows.md': 'Workflows',
  'data-and-concepts.md': 'Data & Concepts',
  'integrations.md': 'Integrations',
  'constraints-and-gaps.md': 'Constraints & Gaps',
  'changelog.md': 'Changelog',
};

export function isSafeHref(href: string): boolean {
  return SAFE_URL_PATTERN.test(href.trim());
}

export function hasMermaidBlock(markdown: string): boolean {
  return /```mermaid\b/i.test(markdown);
}

export function formatDocLabel(fileName: string): string {
  const known = DOC_LABELS[fileName.toLowerCase()];
  if (known) return known;
  return fileName
    .replace(/\.md$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function sortDocFileNames(files: readonly string[]): readonly string[] {
  return [...files].sort((a, b) => {
    const ia = DOC_ORDER.indexOf(a.toLowerCase());
    const ib = DOC_ORDER.indexOf(b.toLowerCase());
    if (ia !== -1 && ib !== -1) return ia - ib;
    if (ia !== -1) return -1;
    if (ib !== -1) return 1;
    return a.localeCompare(b);
  });
}

export function tokenizeInline(input: string): readonly InlineToken[] {
  const tokens: InlineToken[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;

  for (const match of input.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ kind: 'text', text: input.slice(lastIndex, idx) });
    }
    const raw = match[0];
    if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push({ kind: 'code', text: raw.slice(1, -1) });
    } else if (raw.startsWith('**') && raw.endsWith('**')) {
      const inner = raw.slice(2, -2);
      if (inner.includes('`')) {
        let pos = 0;
        for (const cm of inner.matchAll(/`([^`]+)`/g)) {
          const ci = cm.index ?? 0;
          if (ci > pos) tokens.push({ kind: 'strong', text: inner.slice(pos, ci) });
          tokens.push({ kind: 'code', text: cm[1] });
          pos = ci + cm[0].length;
        }
        if (pos < inner.length) tokens.push({ kind: 'strong', text: inner.slice(pos) });
      } else {
        tokens.push({ kind: 'strong', text: inner });
      }
    } else if (raw.startsWith('~~') && raw.endsWith('~~')) {
      tokens.push({ kind: 'del', text: raw.slice(2, -2) });
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push({ kind: 'em', text: raw.slice(1, -1) });
    } else if (raw.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
      if (linkMatch && isSafeHref(linkMatch[2])) {
        tokens.push({ kind: 'link', label: linkMatch[1], href: linkMatch[2].trim() });
      } else {
        tokens.push({ kind: 'text', text: linkMatch ? linkMatch[1] : raw });
      }
    }
    lastIndex = idx + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: 'text', text: input.slice(lastIndex) });
  }
  return tokens;
}

function splitTableRow(line: string): readonly string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  return /^\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?$/.test(trimmed);
}

export function parseMarkdown(markdown: string): readonly MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code or Mermaid block
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      const lang = (fenceMatch[1] ?? '').toLowerCase();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        body.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const code = body.join('\n').trimEnd();
      if (lang === 'mermaid') {
        blocks.push({ kind: 'mermaid', id: nextId('mermaid'), source: code });
      } else {
        blocks.push({ kind: 'code', id: nextId('code'), language: lang || 'text', code });
      }
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ kind: 'hr', id: nextId('hr') });
      i++;
      continue;
    }

    // Heading (# .. ####)
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      blocks.push({ kind: 'heading', id: nextId('h'), level, tokens: tokenizeInline(headingMatch[2].trim()) });
      i++;
      continue;
    }

    // Table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(trimmed).map((cell) => tokenizeInline(cell));
      i += 2;
      const rows: (readonly InlineToken[])[][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]).map((cell) => tokenizeInline(cell)));
        i++;
      }
      blocks.push({ kind: 'table', id: nextId('tbl'), headers, rows });
      continue;
    }

    // Blockquote
    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ kind: 'blockquote', id: nextId('quote'), tokens: tokenizeInline(quoteLines.join(' ')) });
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: (readonly InlineToken[])[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(tokenizeInline(lines[i].trim().replace(/^[-*+]\s+/, '')));
        i++;
      }
      blocks.push({ kind: 'list', id: nextId('ul'), ordered: false, items });
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: (readonly InlineToken[])[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(tokenizeInline(lines[i].trim().replace(/^\d+\.\s+/, '')));
        i++;
      }
      blocks.push({ kind: 'list', id: nextId('ol'), ordered: true, items });
      continue;
    }

    // Paragraph (join consecutive plain lines until next block marker)
    const paraLines: string[] = [trimmed];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        next.startsWith('```') ||
        /^#{1,4}\s+/.test(next) ||
        next.startsWith('>') ||
        /^[-*+]\s+/.test(next) ||
        /^\d+\.\s+/.test(next) ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(next) ||
        (next.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push({ kind: 'paragraph', id: nextId('p'), tokens: tokenizeInline(paraLines.join(' ')) });
  }

  return blocks;
}
