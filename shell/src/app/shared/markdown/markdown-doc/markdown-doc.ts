import { NgTemplateOutlet } from '@angular/common';
import { Component, effect, inject, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCheck, lucideCopy } from '@ng-icons/lucide';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmCard, HlmCardContent, HlmCardHeader } from '@spartan-ng/helm/card';
import { HlmIcon } from '@spartan-ng/helm/icon';
import { HlmSeparator } from '@spartan-ng/helm/separator';
import { HlmTable, HlmTableContainer, HlmTBody, HlmTd, HlmTh, HlmTHead, HlmTr } from '@spartan-ng/helm/table';
import { HlmBlockquote, HlmCode, HlmH2, HlmH3, HlmH4, HlmP, HlmUl } from '@spartan-ng/helm/typography';
import { MermaidDiagram } from '../mermaid-diagram/mermaid-diagram';
import { MarkdownDocViewModel } from './markdown-doc.view-model';

/**
 * Declarative, XSS-safe GitHub-Flavored Markdown renderer with embedded Mermaid SVG diagrams.
 * Uses Angular control flow over typed AST tokens with zero `innerHTML` usage.
 */
@Component({
  selector: 'app-markdown-doc',
  imports: [
    NgTemplateOutlet,
    NgIcon,
    HlmBadge,
    HlmButton,
    HlmCard,
    HlmCardContent,
    HlmCardHeader,
    HlmIcon,
    HlmSeparator,
    HlmTable,
    HlmTableContainer,
    HlmTBody,
    HlmTd,
    HlmTh,
    HlmTHead,
    HlmTr,
    HlmBlockquote,
    HlmCode,
    HlmH2,
    HlmH3,
    HlmH4,
    HlmP,
    HlmUl,
    MermaidDiagram,
  ],
  providers: [
    MarkdownDocViewModel,
    provideIcons({
      lucideCheck,
      lucideCopy,
    }),
  ],
  templateUrl: './markdown-doc.html',
  styleUrl: './markdown-doc.css',
})
export class MarkdownDoc {
  readonly markdown = input.required<string>();
  readonly showRaw = input(false);

  protected readonly vm = inject(MarkdownDocViewModel);

  constructor() {
    effect(() => {
      this.vm.syncMarkdown(this.markdown());
    });
  }
}
