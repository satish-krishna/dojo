import type { Signal } from '@angular/core';

/** Built-in status message categories provided by the shell out of the box. */
export const DOJO_MESSAGE_CATEGORIES = {
  waiting: 'waiting',
  loading: 'loading',
  syncing: 'syncing',
  building: 'building',
} as const;

/** A built-in category or any module-defined custom category (for example `knowledge.bundling`). */
export type DojoMessageCategory =
  | (typeof DOJO_MESSAGE_CATEGORIES)[keyof typeof DOJO_MESSAGE_CATEGORIES]
  | (string & {});

/**
 * Shared Dojo status/progress message registry. Modules can push their own categories of rotating messages
 * and consume them through the shared status ticker component for Coming Soon screens or long-running progress.
 */
export interface DojoStatusMessagesPort {
  /** Registers or appends trimmed, deduplicated messages under a category. */
  register(category: DojoMessageCategory, messages: readonly string[]): void;
  /** Replaces all messages for a category with the provided list. */
  replace(category: DojoMessageCategory, messages: readonly string[]): void;
  /** Reactive read-only signal of messages for the requested category (falls back to `waiting` when empty). */
  messages(category?: DojoMessageCategory): Signal<readonly string[]>;
  /** All currently registered category keys. */
  readonly categories: Signal<readonly string[]>;
}
