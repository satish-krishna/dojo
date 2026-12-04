import { Injectable, InjectionToken, type Signal, signal } from '@angular/core';
import type { DojoLogCategory, DojoLogSeverity } from '@satish-krishna/dojo-shell-contract';

/** Normalized in-session snapshot of an OpenTelemetry `ReadableLogRecord`. */
export interface DojoActivityLogEntry {
  readonly id: string;
  readonly timestamp: string;
  readonly observedTimestamp: string;
  readonly severityNumber: number;
  readonly severityText: string;
  readonly severity: DojoLogSeverity;
  readonly category: DojoLogCategory;
  readonly sourceModule: string;
  readonly body: string;
  readonly eventName?: string;
  readonly correlationId?: string;
  readonly attributes: Readonly<Record<string, string>>;
}

export interface ActivityLogQuery {
  readonly search?: string;
  readonly severity?: DojoLogSeverity | 'all';
  readonly category?: DojoLogCategory | 'all';
  readonly sourceModule?: string;
}

/**
 * Storage and retrieval abstraction for session activity logs. Swappable via `ACTIVITY_LOG_STORE` so future
 * deployments can back queries with a remote OTel collector/audit store without changing callers or UI.
 */
export interface ActivityLogStore {
  readonly entries: Signal<readonly DojoActivityLogEntry[]>;
  append(entry: DojoActivityLogEntry): void;
  query(filter?: ActivityLogQuery): readonly DojoActivityLogEntry[];
  clear(): void;
}

export const ACTIVITY_LOG_STORE = new InjectionToken<ActivityLogStore>('ACTIVITY_LOG_STORE');

const MAX_SESSION_ENTRIES = 500;

/**
 * Default in-session storage implementation: holds log records strictly in memory for the current browser session
 * (never persisted to localStorage, sessionStorage, or disk).
 */
@Injectable({ providedIn: 'root' })
export class InMemoryActivityLogStore implements ActivityLogStore {
  private readonly records = signal<readonly DojoActivityLogEntry[]>([]);

  readonly entries = this.records.asReadonly();

  append(entry: DojoActivityLogEntry): void {
    this.records.update((items) => [entry, ...items].slice(0, MAX_SESSION_ENTRIES));
  }

  query(filter: ActivityLogQuery = {}): readonly DojoActivityLogEntry[] {
    const search = filter.search?.trim().toLowerCase() ?? '';
    const severity = filter.severity ?? 'all';
    const category = filter.category ?? 'all';
    const sourceModule = filter.sourceModule?.trim().toLowerCase() ?? '';

    return this.records().filter((entry) => {
      if (severity !== 'all' && entry.severity !== severity) return false;
      if (category !== 'all' && entry.category !== category) return false;
      if (sourceModule && entry.sourceModule.toLowerCase() !== sourceModule) return false;
      if (!search) return true;
      if (entry.body.toLowerCase().includes(search)) return true;
      if (entry.sourceModule.toLowerCase().includes(search)) return true;
      if (entry.eventName?.toLowerCase().includes(search)) return true;
      return Object.entries(entry.attributes).some(
        ([k, v]) => k.toLowerCase().includes(search) || v.toLowerCase().includes(search),
      );
    });
  }

  clear(): void {
    this.records.set([]);
  }
}
