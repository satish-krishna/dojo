import { Component, type ElementRef, effect, inject, input, output, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCode2, lucideCopy, lucideNetwork, lucideRotateCcw, lucideZoomIn, lucideZoomOut } from '@ng-icons/lucide';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCard, HlmCardContent, HlmCardHeader } from '@spartan-ng/helm/card';
import { HlmIcon } from '@spartan-ng/helm/icon';
import { HlmCode, HlmMuted } from '@spartan-ng/helm/typography';
import { buildMermaidSvg } from '../mermaid-renderer';
import { MermaidDiagramViewModel } from './mermaid-diagram.view-model';

/**
 * Strict-CSP, white-labelled Mermaid SVG renderer with Diagram/Source toggle, zoom controls,
 * copy-to-clipboard, and optional interactive node clicks.
 */
@Component({
  selector: 'app-mermaid-diagram',
  imports: [NgIcon, HlmBadge, HlmButton, HlmCard, HlmCardContent, HlmCardHeader, HlmIcon, HlmCode, HlmMuted],
  providers: [
    MermaidDiagramViewModel,
    provideIcons({
      lucideCheck,
      lucideCode2,
      lucideCopy,
      lucideNetwork,
      lucideRotateCcw,
      lucideZoomIn,
      lucideZoomOut,
    }),
  ],
  templateUrl: './mermaid-diagram.html',
  styleUrl: './mermaid-diagram.css',
})
export class MermaidDiagram {
  readonly source = input.required<string>();
  readonly interactive = input(false);
  readonly nodeSelect = output<{ readonly nodeId: string; readonly label: string }>();

  protected readonly vm = inject(MermaidDiagramViewModel);
  private readonly canvasRef = viewChild<ElementRef<HTMLDivElement>>('canvas');

  constructor() {
    effect(() => {
      this.vm.syncSource(this.source());
    });

    effect(() => {
      const host = this.canvasRef()?.nativeElement;
      const src = this.vm.source();
      const zoom = this.vm.zoomPercent();
      const showSource = this.vm.showSource();
      const interactive = this.interactive();

      if (!host) return;
      host.replaceChildren();
      if (showSource || !src.trim()) return;

      const rendered = buildMermaidSvg(host.ownerDocument, src, {
        zoomPercent: zoom,
        interactive,
        onNodeClick: interactive ? (nodeId, label) => this.nodeSelect.emit({ nodeId, label }) : undefined,
      });

      if (rendered.svg) {
        host.appendChild(rendered.svg);
      }
    });
  }
}
