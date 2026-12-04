import { buildMermaidSvg, parseMermaid } from './mermaid-renderer';

describe('mermaid-renderer', () => {
  it('parses and renders a flowchart LR with subgraphs, shapes, and labeled edges', () => {
    const src = [
      'flowchart LR',
      '    subgraph Platform["Dojo Platform"]',
      '        UI["Angular Shell"] -->|"IPC"| HOST[".NET Host"]',
      '        HOST -. "Gate" .-> GATE{"Human Approver"}',
      '    end',
    ].join('\n');

    const parsed = parseMermaid(src);
    expect(parsed.kind).toBe('flowchart');
    expect(parsed.subgraphs.length).toBe(1);
    expect(parsed.nodes.length).toBe(3);
    expect(parsed.edges.length).toBe(2);
    expect(parsed.edges[1].dashed).toBe(true);

    let clicked: string | null = null;
    const result = buildMermaidSvg(document, src, {
      interactive: true,
      onNodeClick: (id) => {
        clicked = id;
      },
    });
    expect(result.svg).not.toBeNull();
    expect(result.svg?.querySelectorAll('[data-mermaid-node]').length).toBe(3);

    const uiNode = result.svg?.querySelector('[data-mermaid-node="UI"]');
    uiNode?.dispatchEvent(new MouseEvent('click'));
    expect(clicked).toBe('UI');
  });

  it('parses and renders a sequenceDiagram with participants and messages', () => {
    const src = [
      'sequenceDiagram',
      '    participant Eng as Engineer',
      '    Eng->>Gate: Submit kit draft',
      '    Gate-->>Eng: Approved',
    ].join('\n');

    const parsed = parseMermaid(src);
    expect(parsed.kind).toBe('sequence');
    expect(parsed.participants.length).toBe(2);
    expect(parsed.messages.length).toBe(2);
    expect(parsed.messages[1].dashed).toBe(true);

    const result = buildMermaidSvg(document, src, { zoomPercent: 115 });
    expect(result.svg).not.toBeNull();
    expect(Number(result.svg?.getAttribute('width'))).toBeGreaterThan(result.width);
  });

  it('parses stateDiagram-v2 and erDiagram and falls back cleanly on unknown types', () => {
    expect(parseMermaid('stateDiagram-v2\n  [*] --> Draft\n  Draft --> Approved : sign-off').nodes.length).toBe(3);
    expect(parseMermaid('erDiagram\n  CUSTOMER ||--o{ INVOICE : places').edges.length).toBe(1);

    const fallback = buildMermaidSvg(document, 'pie title Unknown\n "A" : 50');
    expect(fallback.kind).toBe('unsupported');
    expect(fallback.svg).toBeNull();
  });
});
