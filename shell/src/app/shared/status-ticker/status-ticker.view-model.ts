import { DestroyRef, Injectable, inject, signal } from '@angular/core';
import {
  DOJO_MESSAGE_CATEGORIES,
  DOJO_STATUS_MESSAGES,
  type DojoMessageCategory,
} from '@satish-krishna/dojo-shell-contract';
import { ShellStatusMessagesService } from '../../shell-contract/shell-status-messages.service';

const TICK_MS = 100;
const DEFAULT_ROTATE_MS = 5000;

/**
 * Component-scoped ViewModel for the shared `<app-status-ticker>` component.
 * Reads categorized geeky status/progress messages from `DOJO_STATUS_MESSAGES`, rotates them on a
 * steady cadence (respecting reduced-motion preferences), and supports Pause/Resume, Next quip,
 * and explicit caller progress percentages (`0..100`) for active module operations.
 */
@Injectable()
export class StatusTickerViewModel {
  private readonly registry = inject(DOJO_STATUS_MESSAGES, { optional: true }) ?? inject(ShellStatusMessagesService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly messageIndex = signal(0);
  private readonly cycleProgress = signal(0);
  private elapsedMs = 0;

  readonly paused = signal(this.prefersReducedMotion());

  constructor() {
    if (typeof globalThis.setInterval === 'function') {
      const timer = globalThis.setInterval(() => {
        if (this.paused()) return;
        this.elapsedMs += TICK_MS;
        if (this.elapsedMs >= DEFAULT_ROTATE_MS) {
          this.elapsedMs = 0;
          this.cycleProgress.set(0);
          this.messageIndex.update((i) => i + 1);
        } else {
          this.cycleProgress.set(Math.min(100, Math.round((this.elapsedMs / DEFAULT_ROTATE_MS) * 100)));
        }
      }, TICK_MS);

      this.destroyRef.onDestroy(() => {
        globalThis.clearInterval(timer);
      });
    }
  }

  currentMessage(category: DojoMessageCategory, override: readonly string[] | null): string {
    const list = this.resolveList(category, override);
    if (list.length === 0) return 'Standing by…';
    return list[this.messageIndex() % list.length];
  }

  counterLabel(category: DojoMessageCategory, override: readonly string[] | null): string {
    const list = this.resolveList(category, override);
    if (list.length === 0) return '00 / 00';
    const current = (this.messageIndex() % list.length) + 1;
    return `${String(current).padStart(2, '0')} / ${String(list.length).padStart(2, '0')}`;
  }

  progressPercent(explicitProgress: number | null): number {
    if (typeof explicitProgress === 'number' && Number.isFinite(explicitProgress)) {
      return Math.max(0, Math.min(100, Math.round(explicitProgress)));
    }
    return this.cycleProgress();
  }

  togglePause(): void {
    this.paused.update((v) => !v);
  }

  next(category: DojoMessageCategory, override: readonly string[] | null): void {
    const list = this.resolveList(category, override);
    this.elapsedMs = 0;
    this.cycleProgress.set(0);
    if (list.length > 0) {
      this.messageIndex.update((i) => (i + 1) % list.length);
    }
  }

  private resolveList(category: DojoMessageCategory, override: readonly string[] | null): readonly string[] {
    if (override && override.length > 0) return override;
    return this.registry.messages(category || DOJO_MESSAGE_CATEGORIES.waiting)();
  }

  private prefersReducedMotion(): boolean {
    try {
      return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    } catch {
      return false;
    }
  }
}
