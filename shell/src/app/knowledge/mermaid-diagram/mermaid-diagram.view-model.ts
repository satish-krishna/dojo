import { Injectable, computed, signal } from '@angular/core';
import { parseMermaid } from '../mermaid-renderer';

/**
 * Component-scoped ViewModel for `<app-mermaid-diagram>`.
 * Manages Diagram/Source toggle, zoom level, copy feedback, and diagram metadata.
 */
@Injectable()
export class MermaidDiagramViewModel {
  readonly source = signal('');
  readonly showSource = signal(false);
  readonly zoomPercent = signal(100);
  readonly copied = signal(false);

  private readonly parsed = computed(() => parseMermaid(this.source()));
  readonly kindLabel = computed(() => this.parsed().kindLabel);
  readonly isSupported = computed(() => {
    const p = this.parsed();
    if (p.kind === 'sequence') return p.participants.length > 0;
    return p.kind !== 'unsupported' && p.nodes.length > 0;
  });

  syncSource(nextSource: string): void {
    if (this.source() !== nextSource) {
      this.source.set(nextSource);
    }
  }

  toggleSource(): void {
    this.showSource.update((v) => !v);
  }

  zoomIn(): void {
    this.zoomPercent.update((z) => Math.min(160, z + 15));
  }

  zoomOut(): void {
    this.zoomPercent.update((z) => Math.max(70, z - 15));
  }

  resetZoom(): void {
    this.zoomPercent.set(100);
  }

  copySource(): void {
    const text = this.source();
    if (!text) return;
    globalThis.navigator?.clipboard?.writeText(text).catch(() => {});
    this.copied.set(true);
    globalThis.setTimeout(() => this.copied.set(false), 1800);
  }
}
