/**
 * Zero-dependency, strict-CSP-safe Mermaid diagram parser & SVG DOM renderer.
 *
 * Uses brand CSS custom properties (`var(--card)`, `var(--secondary)`, `var(--border)`,
 * `var(--primary)`, `var(--foreground)`, `var(--muted-foreground)`) so diagrams automatically
 * match any white-labelled brand bundle and switch cleanly between dark and light themes.
 *
 * Supported diagram families:
 *   - flowchart / graph (LR, RL, TD, TB) with subgraphs, node shapes, and labeled arrows
 *   - sequenceDiagram with participants/actors, solid/dashed arrows, and notes
 *   - stateDiagram / stateDiagram-v2
 *   - erDiagram / classDiagram
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

export type MermaidDiagramKind = 'flowchart' | 'sequence' | 'state' | 'er' | 'class' | 'unsupported';

export interface MermaidDiagramNode {
  readonly id: string;
  readonly label: string;
  readonly shape: 'rect' | 'round' | 'stadium' | 'diamond' | 'circle';
  readonly subgraphId?: string;
}

export interface MermaidDiagramEdge {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly dashed: boolean;
  readonly bidirectional: boolean;
}

export interface MermaidSubgraph {
  readonly id: string;
  readonly label: string;
  readonly nodeIds: readonly string[];
}

export interface MermaidSequenceMessage {
  readonly from: string;
  readonly to: string;
  readonly label: string;
  readonly dashed: boolean;
}

export interface ParsedMermaidDiagram {
  readonly kind: MermaidDiagramKind;
  readonly kindLabel: string;
  readonly direction: 'LR' | 'RL' | 'TD';
  readonly nodes: readonly MermaidDiagramNode[];
  readonly edges: readonly MermaidDiagramEdge[];
  readonly subgraphs: readonly MermaidSubgraph[];
  readonly participants: readonly { readonly id: string; readonly label: string }[];
  readonly messages: readonly MermaidSequenceMessage[];
}

function cleanLabel(raw: string): string {
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\\n/g, '\n');
}

function splitLines(label: string, maxChars = 26): readonly string[] {
  const out: string[] = [];
  for (const part of label.split('\n')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.length <= maxChars) {
      out.push(trimmed);
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const w of words) {
      if (!current) {
        current = w;
      } else if (current.length + 1 + w.length <= maxChars) {
        current += ` ${w}`;
      } else {
        out.push(current);
        current = w;
      }
    }
    if (current) out.push(current);
  }
  return out.length > 0 ? out.slice(0, 4) : [''];
}

function parseNodeToken(token: string): { id: string; label?: string; shape?: MermaidDiagramNode['shape'] } | null {
  const trimmed = token.trim();
  if (!trimmed) return null;
  if (trimmed === '[*]') {
    return { id: '__start_end__', label: '', shape: 'circle' };
  }
  const m = /^([A-Za-z0-9_.-]+)(?:\(\[([^\]]+)\]\)|\[\(([^)]+)\)\]|\{\{([^}]+)\}\}|\{([^}]+)\}|\[([^\]]+)\]|\(([^)]+)\))?$/.exec(
    trimmed,
  );
  if (!m) return null;
  const id = m[1];
  if (m[2] !== undefined) return { id, label: cleanLabel(m[2]), shape: 'stadium' };
  if (m[3] !== undefined) return { id, label: cleanLabel(m[3]), shape: 'round' };
  if (m[4] !== undefined) return { id, label: cleanLabel(m[4]), shape: 'diamond' };
  if (m[5] !== undefined) return { id, label: cleanLabel(m[5]), shape: 'diamond' };
  if (m[6] !== undefined) return { id, label: cleanLabel(m[6]), shape: 'rect' };
  if (m[7] !== undefined) return { id, label: cleanLabel(m[7]), shape: 'round' };
  return { id };
}

function parseFlowchart(lines: readonly string[], direction: 'LR' | 'RL' | 'TD'): ParsedMermaidDiagram {
  const nodeMap = new Map<string, { id: string; label: string; shape: MermaidDiagramNode['shape']; subgraphId?: string }>();
  const edges: MermaidDiagramEdge[] = [];
  const subgraphs: { id: string; label: string; nodeIds: string[] }[] = [];
  const subgraphStack: { id: string; label: string; nodeIds: string[] }[] = [];

  const registerNode = (token: string): string | null => {
    const parsed = parseNodeToken(token);
    if (!parsed) return null;
    const activeSg = subgraphStack[subgraphStack.length - 1];
    const existing = nodeMap.get(parsed.id);
    if (!existing) {
      nodeMap.set(parsed.id, {
        id: parsed.id,
        label: parsed.label ?? parsed.id,
        shape: parsed.shape ?? 'rect',
        subgraphId: activeSg?.id,
      });
    } else {
      if (parsed.label) existing.label = parsed.label;
      if (parsed.shape) existing.shape = parsed.shape;
      if (!existing.subgraphId && activeSg) existing.subgraphId = activeSg.id;
    }
    if (activeSg && !activeSg.nodeIds.includes(parsed.id)) {
      activeSg.nodeIds.push(parsed.id);
    }
    return parsed.id;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || /^(classDef|class|style|linkStyle|click)\b/i.test(line)) {
      continue;
    }

    const sgMatch = /^subgraph\s+([A-Za-z0-9_.-]+)(?:\s*\[([^\]]+)\]|\s+(.+))?$/i.exec(line);
    if (sgMatch) {
      const id = sgMatch[1];
      const label = cleanLabel(sgMatch[2] ?? sgMatch[3] ?? id);
      const sg = { id, label, nodeIds: [] as string[] };
      subgraphs.push(sg);
      subgraphStack.push(sg);
      continue;
    }

    if (line === 'end') {
      subgraphStack.pop();
      continue;
    }

    // Edge pattern supporting chained arrows: A -->|"lbl"| B -- "lbl2" --> C
    const arrowRegex = /\s*(<-->|-->|==>|-\.->|--\s+[^-]+\s+-->|-\.\s+[^.]+\s+\.->|---)\s*(?:\|([^|]+)\|)?\s*/g;
    const parts: string[] = [];
    const arrows: { op: string; label: string }[] = [];
    let last = 0;

    for (const match of line.matchAll(arrowRegex)) {
      const idx = match.index ?? 0;
      parts.push(line.slice(last, idx).trim());
      const op = match[1].trim();
      let label = match[2] ? cleanLabel(match[2]) : '';
      if (!label) {
        const inlineSolid = /^--\s+(.+?)\s+-->$/.exec(op);
        const inlineDashed = /^-\.\s+(.+?)\s+\.->$/.exec(op);
        if (inlineSolid) label = cleanLabel(inlineSolid[1]);
        else if (inlineDashed) label = cleanLabel(inlineDashed[1]);
      }
      arrows.push({ op, label });
      last = idx + match[0].length;
    }

    if (arrows.length > 0) {
      parts.push(line.slice(last).trim());
      for (let idx = 0; idx < arrows.length; idx++) {
        const fromId = registerNode(parts[idx]);
        const toId = registerNode(parts[idx + 1]);
        if (fromId && toId) {
          const op = arrows[idx].op;
          edges.push({
            from: fromId,
            to: toId,
            label: arrows[idx].label,
            dashed: op.includes('.'),
            bidirectional: op.startsWith('<'),
          });
        }
      }
      continue;
    }

    // Standalone node declaration
    registerNode(line);
  }

  return {
    kind: 'flowchart',
    kindLabel: 'Flowchart',
    direction,
    nodes: [...nodeMap.values()],
    edges,
    subgraphs,
    participants: [],
    messages: [],
  };
}

function parseSequence(lines: readonly string[]): ParsedMermaidDiagram {
  const participants = new Map<string, string>();
  const messages: MermaidSequenceMessage[] = [];

  const ensureParticipant = (id: string, label?: string) => {
    const cleanId = id.trim();
    if (!cleanId) return;
    if (!participants.has(cleanId)) {
      participants.set(cleanId, label ? cleanLabel(label) : cleanId);
    } else if (label) {
      participants.set(cleanId, cleanLabel(label));
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || /^(autonumber|alt|else|opt|loop|par|and|end|activate|deactivate|rect)\b/i.test(line)) {
      continue;
    }

    const partMatch = /^(?:participant|actor)\s+([A-Za-z0-9_.-]+)(?:\s+as\s+(.+))?$/i.exec(line);
    if (partMatch) {
      ensureParticipant(partMatch[1], partMatch[2]);
      continue;
    }

    const msgMatch = /^([^:\->]+?)\s*(-->>|->>|-->|->)\s*([^:]+?)\s*:\s*(.*)$/.exec(line);
    if (msgMatch) {
      const from = msgMatch[1].trim();
      const op = msgMatch[2];
      const to = msgMatch[3].trim();
      const label = cleanLabel(msgMatch[4]);
      ensureParticipant(from);
      ensureParticipant(to);
      messages.push({ from, to, label, dashed: op.startsWith('--') });
    }
  }

  return {
    kind: 'sequence',
    kindLabel: 'Sequence Diagram',
    direction: 'LR',
    nodes: [],
    edges: [],
    subgraphs: [],
    participants: [...participants.entries()].map(([id, label]) => ({ id, label })),
    messages,
  };
}

function parseStateOrRelation(lines: readonly string[], kind: 'state' | 'er' | 'class'): ParsedMermaidDiagram {
  const nodeMap = new Map<string, MermaidDiagramNode>();
  const edges: MermaidDiagramEdge[] = [];
  let startCount = 0;

  const ensure = (id: string, shape: MermaidDiagramNode['shape'] = 'round', label?: string): string => {
    let resolvedId = id.trim();
    if (resolvedId === '[*]') {
      resolvedId = `state_endpoint_${++startCount}`;
      nodeMap.set(resolvedId, { id: resolvedId, label: '', shape: 'circle' });
      return resolvedId;
    }
    const existing = nodeMap.get(resolvedId);
    if (!existing) {
      nodeMap.set(resolvedId, { id: resolvedId, label: label ?? resolvedId, shape });
    } else if (label) {
      nodeMap.set(resolvedId, { ...existing, label });
    }
    return resolvedId;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('%%') || line === '{' || line === '}') continue;

    if (kind === 'state') {
      const trans = /^(\[\*\]|[A-Za-z0-9_.-]+)\s*-->\s*(\[\*\]|[A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(line);
      if (trans) {
        const from = ensure(trans[1]);
        const to = ensure(trans[2]);
        edges.push({ from, to, label: trans[3] ? cleanLabel(trans[3]) : '', dashed: false, bidirectional: false });
        continue;
      }
      const desc = /^state\s+"([^"]+)"\s+as\s+([A-Za-z0-9_.-]+)$/i.exec(line);
      if (desc) {
        ensure(desc[2], 'round', cleanLabel(desc[1]));
      }
    } else if (kind === 'er') {
      const rel = /^([A-Za-z0-9_.-]+)\s+[|o}{]+[-.]+[|o}{]+\s+([A-Za-z0-9_.-]+)\s*:\s*(.+)$/.exec(line);
      if (rel) {
        const from = ensure(rel[1], 'rect');
        const to = ensure(rel[2], 'rect');
        edges.push({ from, to, label: cleanLabel(rel[3]), dashed: false, bidirectional: false });
      }
    } else {
      const rel = /^([A-Za-z0-9_.-]+)\s*(?:<\|--|--\|>|<--|\.\.>|-->|--|\*--|o--)\s*([A-Za-z0-9_.-]+)(?:\s*:\s*(.+))?$/.exec(
        line,
      );
      if (rel) {
        const from = ensure(rel[1], 'rect');
        const to = ensure(rel[2], 'rect');
        edges.push({ from, to, label: rel[3] ? cleanLabel(rel[3]) : '', dashed: line.includes('..'), bidirectional: false });
      }
    }
  }

  const labelMap: Record<'state' | 'er' | 'class', string> = {
    state: 'State Diagram',
    er: 'ER Diagram',
    class: 'Class Diagram',
  };

  return {
    kind,
    kindLabel: labelMap[kind],
    direction: kind === 'state' ? 'LR' : 'TD',
    nodes: [...nodeMap.values()],
    edges,
    subgraphs: [],
    participants: [],
    messages: [],
  };
}

export function parseMermaid(source: string): ParsedMermaidDiagram {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const firstIdx = lines.findIndex((l) => l.trim() !== '' && !l.trim().startsWith('%%'));
  if (firstIdx === -1) {
    return {
      kind: 'unsupported',
      kindLabel: 'Mermaid',
      direction: 'LR',
      nodes: [],
      edges: [],
      subgraphs: [],
      participants: [],
      messages: [],
    };
  }

  const header = lines[firstIdx].trim();
  const rest = lines.slice(firstIdx + 1);

  const flowMatch = /^(?:flowchart|graph)\s+(LR|RL|TD|TB)\b/i.exec(header);
  if (flowMatch) {
    const rawDir = flowMatch[1].toUpperCase();
    const dir: 'LR' | 'RL' | 'TD' = rawDir === 'RL' ? 'RL' : rawDir === 'LR' ? 'LR' : 'TD';
    return parseFlowchart(rest, dir);
  }
  if (/^sequenceDiagram\b/i.test(header)) {
    return parseSequence(rest);
  }
  if (/^stateDiagram(?:-v2)?\b/i.test(header)) {
    return parseStateOrRelation(rest, 'state');
  }
  if (/^erDiagram\b/i.test(header)) {
    return parseStateOrRelation(rest, 'er');
  }
  if (/^classDiagram\b/i.test(header)) {
    return parseStateOrRelation(rest, 'class');
  }

  return {
    kind: 'unsupported',
    kindLabel: 'Mermaid',
    direction: 'LR',
    nodes: [],
    edges: [],
    subgraphs: [],
    participants: [],
    messages: [],
  };
}

function el(doc: Document, tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

function addArrowMarkers(doc: Document, svg: SVGSVGElement, markerId: string): void {
  const defs = el(doc, 'defs', {});
  const marker = el(doc, 'marker', {
    id: markerId,
    viewBox: '0 0 10 10',
    refX: 9,
    refY: 5,
    markerWidth: 7,
    markerHeight: 7,
    orient: 'auto-start-reverse',
  });
  marker.appendChild(el(doc, 'path', { d: 'M 0 1 L 10 5 L 0 9 z', fill: 'var(--primary)' }));
  defs.appendChild(marker);
  svg.appendChild(defs);
}

export interface MermaidRenderOptions {
  readonly zoomPercent?: number;
  readonly interactive?: boolean;
  readonly onNodeClick?: (nodeId: string, label: string) => void;
}

export interface RenderedMermaidResult {
  readonly svg: SVGSVGElement | null;
  readonly kind: MermaidDiagramKind;
  readonly kindLabel: string;
  readonly width: number;
  readonly height: number;
}

function applySvgDimensions(svg: SVGSVGElement, width: number, height: number, zoomPercent: number): void {
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.style.display = 'block';
  if (zoomPercent === 100) {
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.style.width = '100%';
    svg.style.maxWidth = `${width}px`;
    svg.style.height = 'auto';
  } else {
    const scaledW = Math.round((width * zoomPercent) / 100);
    const scaledH = Math.round((height * zoomPercent) / 100);
    svg.setAttribute('width', String(scaledW));
    svg.setAttribute('height', String(scaledH));
    svg.style.width = `${scaledW}px`;
    svg.style.maxWidth = 'none';
    svg.style.height = `${scaledH}px`;
  }
}

function renderSequenceSvg(
  doc: Document,
  parsed: ParsedMermaidDiagram,
  zoomPercent: number,
  markerId: string,
): RenderedMermaidResult {
  if (parsed.participants.length === 0) {
    return { svg: null, kind: parsed.kind, kindLabel: parsed.kindLabel, width: 0, height: 0 };
  }

  const colW = 186;
  const padX = 28;
  const topY = 20;
  const boxH = 38;
  const rowH = 48;
  const width = Math.max(560, padX * 2 + parsed.participants.length * colW);
  const height = Math.max(160, topY + boxH + parsed.messages.length * rowH + 44);
  const xFor = (id: string) => {
    const idx = parsed.participants.findIndex((p) => p.id === id);
    return padX + Math.max(0, idx) * colW + colW / 2;
  };

  const svg = doc.createElementNS(SVG_NS, 'svg');
  applySvgDimensions(svg, width, height, zoomPercent);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', parsed.kindLabel);
  addArrowMarkers(doc, svg, markerId);

  for (const p of parsed.participants) {
    const cx = xFor(p.id);
    svg.appendChild(
      el(doc, 'line', {
        x1: cx,
        y1: topY + boxH,
        x2: cx,
        y2: height - 16,
        stroke: 'var(--border)',
        'stroke-width': 1.5,
        'stroke-dasharray': '4 4',
      }),
    );
    svg.appendChild(
      el(doc, 'rect', {
        x: cx - 76,
        y: topY,
        width: 152,
        height: boxH,
        rx: 6,
        fill: 'var(--secondary)',
        stroke: 'var(--border)',
        'stroke-width': 1.25,
      }),
    );
    const label = el(doc, 'text', {
      x: cx,
      y: topY + 23,
      'text-anchor': 'middle',
      fill: 'var(--foreground)',
      'font-size': 12,
      'font-weight': 600,
    });
    label.textContent = p.label.length > 22 ? `${p.label.slice(0, 21)}…` : p.label;
    svg.appendChild(label);
  }

  parsed.messages.forEach((msg, idx) => {
    const y = topY + boxH + 30 + idx * rowH;
    const x1 = xFor(msg.from);
    const x2 = xFor(msg.to);
    const lineAttrs: Record<string, string | number> = {
      stroke: 'var(--primary)',
      'stroke-width': 1.6,
      'marker-end': `url(#${markerId})`,
    };
    if (msg.dashed) lineAttrs['stroke-dasharray'] = '5 4';

    if (x1 === x2) {
      svg.appendChild(
        el(doc, 'path', {
          ...lineAttrs,
          d: `M ${x1} ${y - 8} C ${x1 + 54} ${y - 8}, ${x1 + 54} ${y + 12}, ${x1 + 2} ${y + 12}`,
          fill: 'none',
        }),
      );
    } else {
      svg.appendChild(el(doc, 'line', { ...lineAttrs, x1, y1: y, x2, y2: y }));
    }

    if (msg.label) {
      const mid = x1 === x2 ? x1 + 60 : (x1 + x2) / 2;
      const textWidth = Math.min(280, msg.label.length * 6.8 + 16);
      svg.appendChild(
        el(doc, 'rect', {
          x: mid - textWidth / 2,
          y: y - 22,
          width: textWidth,
          height: 18,
          rx: 4,
          fill: 'var(--card)',
        }),
      );
      const t = el(doc, 'text', {
        x: mid,
        y: y - 9,
        'text-anchor': 'middle',
        fill: 'var(--muted-foreground)',
        'font-size': 12,
      });
      t.textContent = msg.label.length > 40 ? `${msg.label.slice(0, 39)}…` : msg.label;
      svg.appendChild(t);
    }
  });

  return { svg, kind: parsed.kind, kindLabel: parsed.kindLabel, width, height };
}

function renderGraphSvg(
  doc: Document,
  parsed: ParsedMermaidDiagram,
  options: MermaidRenderOptions,
  markerId: string,
): RenderedMermaidResult {
  if (parsed.nodes.length === 0) {
    return { svg: null, kind: parsed.kind, kindLabel: parsed.kindLabel, width: 0, height: 0 };
  }

  const zoomPercent = options.zoomPercent ?? 100;
  const horizontal = parsed.direction === 'LR' || parsed.direction === 'RL';

  // Compute topological layer for each node (cycle-safe bounded relaxation).
  const layer = new Map<string, number>();
  for (const n of parsed.nodes) layer.set(n.id, 0);
  const maxPasses = Math.min(parsed.nodes.length, 24);
  for (let pass = 0; pass < maxPasses; pass++) {
    let changed = false;
    for (const e of parsed.edges) {
      if (e.from === e.to) continue;
      const candidate = (layer.get(e.from) ?? 0) + 1;
      if (candidate > (layer.get(e.to) ?? 0) && candidate <= parsed.nodes.length) {
        layer.set(e.to, candidate);
        changed = true;
      }
    }
    if (!changed) break;
  }

  if (parsed.direction === 'RL') {
    const maxL = Math.max(0, ...layer.values());
    for (const [id, l] of layer.entries()) layer.set(id, maxL - l);
  }

  const groups = new Map<number, MermaidDiagramNode[]>();
  for (const n of parsed.nodes) {
    const l = layer.get(n.id) ?? 0;
    const arr = groups.get(l) ?? [];
    arr.push(n);
    groups.set(l, arr);
  }

  const boxW = 196;
  const boxH = 64;
  const gapMain = horizontal ? 96 : 64;
  const gapCross = horizontal ? 32 : 36;
  const pad = 32;
  const sgPad = 18;
  const sgTitleH = 24;

  const layerIndices = [...groups.keys()].sort((a, b) => a - b);
  const maxPerLayer = Math.max(1, ...layerIndices.map((l) => groups.get(l)?.length ?? 1));

  const contentMain = layerIndices.length * (horizontal ? boxW : boxH) + Math.max(0, layerIndices.length - 1) * gapMain;
  const contentCross = maxPerLayer * (horizontal ? boxH : boxW) + Math.max(0, maxPerLayer - 1) * gapCross;

  const width = (horizontal ? contentMain : contentCross) + pad * 2 + (parsed.subgraphs.length > 0 ? sgPad * 2 : 0);
  const height =
    (horizontal ? contentCross : contentMain) + pad * 2 + (parsed.subgraphs.length > 0 ? sgPad * 2 + sgTitleH : 0);

  const pos = new Map<string, { x: number; y: number; w: number; h: number }>();
  const baseOffsetX = pad + (parsed.subgraphs.length > 0 ? sgPad : 0);
  const baseOffsetY = pad + (parsed.subgraphs.length > 0 ? sgPad + sgTitleH : 0);

  layerIndices.forEach((layerKey, lIdx) => {
    const nodesInLayer = groups.get(layerKey) ?? [];
    const span = nodesInLayer.length * (horizontal ? boxH : boxW) + Math.max(0, nodesInLayer.length - 1) * gapCross;
    const crossStart = ((horizontal ? contentCross : contentCross) - span) / 2;

    nodesInLayer.forEach((node, nIdx) => {
      const w = node.shape === 'circle' ? 28 : boxW;
      const h = node.shape === 'circle' ? 28 : boxH;
      if (horizontal) {
        const x = baseOffsetX + lIdx * (boxW + gapMain) + (boxW - w) / 2;
        const y = baseOffsetY + crossStart + nIdx * (boxH + gapCross) + (boxH - h) / 2;
        pos.set(node.id, { x, y, w, h });
      } else {
        const x = baseOffsetX + crossStart + nIdx * (boxW + gapCross) + (boxW - w) / 2;
        const y = baseOffsetY + lIdx * (boxH + gapMain) + (boxH - h) / 2;
        pos.set(node.id, { x, y, w, h });
      }
    });
  });

  const svg = doc.createElementNS(SVG_NS, 'svg');
  applySvgDimensions(svg, width, height, zoomPercent);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', parsed.kindLabel);
  addArrowMarkers(doc, svg, markerId);

  // 1. Subgraph containers
  for (const sg of parsed.subgraphs) {
    const boxes = sg.nodeIds.map((id) => pos.get(id)).filter((b): b is { x: number; y: number; w: number; h: number } => !!b);
    if (boxes.length === 0) continue;
    const minX = Math.min(...boxes.map((b) => b.x)) - sgPad;
    const minY = Math.min(...boxes.map((b) => b.y)) - sgPad - sgTitleH;
    const maxX = Math.max(...boxes.map((b) => b.x + b.w)) + sgPad;
    const maxY = Math.max(...boxes.map((b) => b.y + b.h)) + sgPad;

    svg.appendChild(
      el(doc, 'rect', {
        x: minX,
        y: minY,
        width: maxX - minX,
        height: maxY - minY,
        rx: 10,
        fill: 'var(--card)',
        stroke: 'var(--border)',
        'stroke-width': 1.25,
        'stroke-dasharray': '5 4',
      }),
    );
    const title = el(doc, 'text', {
      x: minX + 12,
      y: minY + 18,
      fill: 'var(--muted-foreground)',
      'font-size': 12,
      'font-weight': 600,
    });
    title.textContent = sg.label;
    svg.appendChild(title);
  }

  // 2. Edges
  for (const edge of parsed.edges) {
    const a = pos.get(edge.from);
    const b = pos.get(edge.to);
    if (!a || !b) continue;

    let d: string;
    let labelX: number;
    let labelY: number;

    if (horizontal) {
      const forward = b.x >= a.x;
      const x1 = forward ? a.x + a.w : a.x;
      const y1 = a.y + a.h / 2;
      const x2 = forward ? b.x - 2 : b.x + b.w + 2;
      const y2 = b.y + b.h / 2;
      if (forward) {
        const mx = (x1 + x2) / 2;
        d = `M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`;
        labelX = mx;
        labelY = (y1 + y2) / 2 - 8;
      } else {
        const curveY = Math.max(a.y + a.h, b.y + b.h) + 28;
        d = `M ${a.x + a.w / 2} ${a.y + a.h} C ${a.x + a.w / 2} ${curveY}, ${b.x + b.w / 2} ${curveY}, ${b.x + b.w / 2} ${b.y + b.h + 2}`;
        labelX = (a.x + b.x + a.w) / 2;
        labelY = curveY - 4;
      }
    } else {
      const x1 = a.x + a.w / 2;
      const y1 = a.y + a.h;
      const x2 = b.x + b.w / 2;
      const y2 = b.y - 2;
      const my = (y1 + y2) / 2;
      d = `M ${x1} ${y1} C ${x1} ${my}, ${x2} ${my}, ${x2} ${y2}`;
      labelX = (x1 + x2) / 2;
      labelY = my - 6;
    }

    const pathAttrs: Record<string, string | number> = {
      d,
      fill: 'none',
      stroke: 'var(--primary)',
      'stroke-width': 1.6,
      'marker-end': `url(#${markerId})`,
    };
    if (edge.dashed) pathAttrs['stroke-dasharray'] = '5 4';
    if (edge.bidirectional) pathAttrs['marker-start'] = `url(#${markerId})`;
    svg.appendChild(el(doc, 'path', pathAttrs));

    if (edge.label) {
      const short = edge.label.length > 26 ? `${edge.label.slice(0, 25)}…` : edge.label;
      const pillW = short.length * 6.8 + 14;
      svg.appendChild(
        el(doc, 'rect', {
          x: labelX - pillW / 2,
          y: labelY - 12,
          width: pillW,
          height: 18,
          rx: 4,
          fill: 'var(--card)',
          stroke: 'var(--border)',
          'stroke-width': 0.75,
        }),
      );
      const t = el(doc, 'text', {
        x: labelX,
        y: labelY + 1,
        'text-anchor': 'middle',
        fill: 'var(--muted-foreground)',
        'font-size': 11.5,
      });
      t.textContent = short;
      svg.appendChild(t);
    }
  }

  // 3. Nodes
  for (const node of parsed.nodes) {
    const b = pos.get(node.id);
    if (!b) continue;
    const group = el(doc, 'g', {
      'data-mermaid-node': node.id,
      ...(options.interactive ? { role: 'button', tabindex: 0 } : {}),
    });

    if (options.interactive && options.onNodeClick) {
      group.style.cursor = 'pointer';
      const handle = () => options.onNodeClick?.(node.id, node.label);
      group.addEventListener('click', handle);
      group.addEventListener('keydown', (evt) => {
        const key = (evt as KeyboardEvent).key;
        if (key === 'Enter' || key === ' ') {
          evt.preventDefault();
          handle();
        }
      });
    }

    const stroke = options.interactive ? 'var(--primary)' : 'var(--border)';
    const strokeW = options.interactive ? 1.6 : 1.25;

    if (node.shape === 'circle') {
      group.appendChild(
        el(doc, 'circle', {
          cx: b.x + b.w / 2,
          cy: b.y + b.h / 2,
          r: 11,
          fill: 'var(--primary)',
          stroke: 'var(--border)',
          'stroke-width': 1.5,
        }),
      );
    } else if (node.shape === 'diamond') {
      const cx = b.x + b.w / 2;
      const cy = b.y + b.h / 2;
      group.appendChild(
        el(doc, 'polygon', {
          points: `${cx},${b.y - 4} ${b.x + b.w + 4},${cy} ${cx},${b.y + b.h + 4} ${b.x - 4},${cy}`,
          fill: 'var(--secondary)',
          stroke: 'var(--primary)',
          'stroke-width': 1.4,
        }),
      );
    } else {
      const rx = node.shape === 'stadium' ? b.h / 2 : node.shape === 'round' ? 14 : 8;
      group.appendChild(
        el(doc, 'rect', {
          x: b.x,
          y: b.y,
          width: b.w,
          height: b.h,
          rx,
          fill: 'var(--secondary)',
          stroke,
          'stroke-width': strokeW,
        }),
      );
    }

    const lines = splitLines(node.label);
    const lineH = 16;
    const totalTextH = lines.length * lineH;
    const startY = b.y + (b.h - totalTextH) / 2 + 12;

    lines.forEach((ln, idx) => {
      const t = el(doc, 'text', {
        x: b.x + b.w / 2,
        y: startY + idx * lineH,
        'text-anchor': 'middle',
        fill: idx === 0 ? 'var(--foreground)' : 'var(--muted-foreground)',
        'font-size': 12,
        'font-weight': idx === 0 ? 600 : 400,
      });
      t.textContent = ln;
      group.appendChild(t);
    });

    svg.appendChild(group);
  }

  return { svg, kind: parsed.kind, kindLabel: parsed.kindLabel, width, height };
}

let markerSeq = 0;

export function buildMermaidSvg(
  doc: Document,
  source: string,
  options: MermaidRenderOptions = {},
): RenderedMermaidResult {
  const parsed = parseMermaid(source);
  const markerId = `dojo-mermaid-arrow-${++markerSeq}`;
  const zoomPercent = options.zoomPercent ?? 100;

  if (parsed.kind === 'sequence') {
    return renderSequenceSvg(doc, parsed, zoomPercent, markerId);
  }
  if (parsed.kind === 'flowchart' || parsed.kind === 'state' || parsed.kind === 'er' || parsed.kind === 'class') {
    return renderGraphSvg(doc, parsed, options, markerId);
  }
  return { svg: null, kind: 'unsupported', kindLabel: 'Mermaid', width: 0, height: 0 };
}
