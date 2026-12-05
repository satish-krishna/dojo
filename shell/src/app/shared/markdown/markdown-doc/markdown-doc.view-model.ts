import { Injectable, computed, signal } from '@angular/core';
import { type MarkdownBlock, parseMarkdown } from '../markdown-ast';

/**
 * Component-scoped ViewModel for `<app-markdown-doc>`.
 * Parses Markdown into a typed AST and tracks copy feedback for code blocks.
 */
@Injectable()
export class MarkdownDocViewModel {
  readonly markdown = signal('');
  readonly copiedBlockId = signal<string | null>(null);

  readonly blocks = computed<readonly MarkdownBlock[]>(() => parseMarkdown(this.markdown()));

  syncMarkdown(next: string): void {
    if (this.markdown() !== next) {
      this.markdown.set(next);
    }
  }

  copyCode(blockId: string, code: string): void {
    globalThis.navigator?.clipboard?.writeText(code).catch(() => {});
    this.copiedBlockId.set(blockId);
    globalThis.setTimeout(() => {
      if (this.copiedBlockId() === blockId) {
        this.copiedBlockId.set(null);
      }
    }, 1800);
  }
}
