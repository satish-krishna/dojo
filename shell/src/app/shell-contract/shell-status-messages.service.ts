import { Injectable, computed, signal, type Signal } from '@angular/core';
import {
  DOJO_MESSAGE_CATEGORIES,
  type DojoMessageCategory,
  type DojoStatusMessagesPort,
} from '@satish-krishna/dojo-shell-contract';

const DEFAULT_MESSAGES: Record<string, readonly string[]> = {
  [DOJO_MESSAGE_CATEGORIES.waiting]: [
    'Compiling patience.ts — 0 errors, 14 warnings about premature excitement.',
    'Reticulating splines… and waiting for the human approver to finish their coffee.',
    'Teaching the agents not to push straight to main. Almost there.',
    'Negotiating with the Halting Problem. Still running, obviously.',
    'Warming up the flux capacitor to 1.21 gigawatts of context tokens.',
    'Waiting on DNS propagation across the multiverse. Check back shortly.',
    'Defragmenting the neural pathways and alphabetizing the YAML.',
    'Downloading more RAM for this module… ETA: two sprints and an espresso.',
    'Polishing pixels to WCAG AA contrast so even dark-mode owls approve.',
    'Our rubber duck is reviewing the architecture diagram. Hold tight.',
  ],
  [DOJO_MESSAGE_CATEGORIES.loading]: [
    'Fetching bytes from the ether… please keep hands inside the viewport.',
    'Hydrating reactive signals and aligning the dependency graph.',
    'Warming up the cache so the next click feels instantaneous.',
    'Reading manifests faster than a human reads release notes.',
  ],
  [DOJO_MESSAGE_CATEGORIES.syncing]: [
    'Verifying SHA-256 checksums so zero bits wander off.',
    'Aligning local files with the latest approved snapshot.',
    'Packing context files cleanly without waking the legacy monolith.',
    'Finishing sync — your local workspace will be ready in a moment.',
  ],
  [DOJO_MESSAGE_CATEGORIES.building]: [
    'Tree-shaking unused excuses out of the production bundle.',
    'Running deterministic checks before handing off to a human.',
    'Assembling artifacts with zero hardcoded brand tokens.',
    'Checking every contract seam twice so runtime stays quiet.',
  ],
};

function normalizeMessages(items: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const raw of items) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      normalized.push(trimmed);
    }
  }
  return normalized;
}

/**
 * Shared shell implementation of `DOJO_STATUS_MESSAGES`. Pre-seeded with white-labelled, geeky messages across
 * built-in categories (`waiting`, `loading`, `syncing`, `building`); modules can register or replace their own
 * custom categories at runtime for Coming Soon pages or live progress indicators.
 */
@Injectable({ providedIn: 'root' })
export class ShellStatusMessagesService implements DojoStatusMessagesPort {
  private readonly store = signal<Record<string, readonly string[]>>({ ...DEFAULT_MESSAGES });

  readonly categories = computed(() => Object.keys(this.store()));

  register(category: DojoMessageCategory, messages: readonly string[]): void {
    const key = category.trim();
    if (!key) return;
    this.store.update((current) => ({
      ...current,
      [key]: normalizeMessages([...(current[key] ?? []), ...messages]),
    }));
  }

  replace(category: DojoMessageCategory, messages: readonly string[]): void {
    const key = category.trim();
    if (!key) return;
    this.store.update((current) => ({
      ...current,
      [key]: normalizeMessages(messages),
    }));
  }

  messages(category: DojoMessageCategory = DOJO_MESSAGE_CATEGORIES.waiting): Signal<readonly string[]> {
    const key = category.trim() || DOJO_MESSAGE_CATEGORIES.waiting;
    return computed(() => {
      const all = this.store();
      const exact = all[key];
      if (exact && exact.length > 0) return exact;
      return all[DOJO_MESSAGE_CATEGORIES.waiting] ?? [];
    });
  }
}
