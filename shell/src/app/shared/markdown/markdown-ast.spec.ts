import { formatDocLabel, hasMermaidBlock, isSafeHref, parseMarkdown, sortDocFileNames, tokenizeInline } from './markdown-ast';

describe('markdown-ast', () => {
  it('parses headings, paragraphs, lists, tables, blockquotes, code blocks, and mermaid blocks', () => {
    const md = [
      '# Overview',
      '',
      'Dojo uses **roles**, *context*, and `gates` with [docs](https://example.com).',
      '',
      '> Human approvers decide.',
      '',
      '- First item',
      '- Second item',
      '',
      '| Col A | Col B |',
      '| --- | --- |',
      '| One | Two |',
      '',
      '```mermaid',
      'flowchart LR',
      '    A["Shell"] --> B["Host"]',
      '```',
      '',
      '```bash',
      'npm run build',
      '```',
    ].join('\n');

    const blocks = parseMarkdown(md);
    expect(blocks.map((b) => b.kind)).toEqual([
      'heading',
      'paragraph',
      'blockquote',
      'list',
      'table',
      'mermaid',
      'code',
    ]);
    expect(hasMermaidBlock(md)).toBe(true);
  });

  it('neutralizes unsafe javascript: and data: links while preserving safe links', () => {
    expect(isSafeHref('https://example.com/docs')).toBe(true);
    expect(isSafeHref('/settings')).toBe(true);
    expect(isSafeHref('javascript:alert(1)')).toBe(false);
    expect(isSafeHref('data:text/html,boom')).toBe(false);

    const tokens = tokenizeInline('Click [bad](javascript:alert(1)) or [good](https://example.com).');
    expect(tokens.some((t) => t.kind === 'link' && t.href === 'https://example.com')).toBe(true);
    expect(tokens.some((t) => t.kind === 'link' && t.href.includes('javascript'))).toBe(false);
  });

  it('sorts canonical Knowledge Base doc files and formats display labels', () => {
    const sorted = sortDocFileNames(['changelog.md', 'custom-guide.md', 'overview.md', 'workflows.md']);
    expect(sorted).toEqual(['overview.md', 'workflows.md', 'changelog.md', 'custom-guide.md']);
    expect(formatDocLabel('data-and-concepts.md')).toBe('Data & Concepts');
    expect(formatDocLabel('custom-guide.md')).toBe('Custom Guide');
  });
});
