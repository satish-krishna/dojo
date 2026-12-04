import { Injectable, computed, inject, signal } from '@angular/core';
import type { DojoLogCategory, DojoLogSeverity } from '@satish-krishna/dojo-shell-contract';
import type { BadgeVariants } from '@spartan-ng/helm/badge';
import { BrandService } from '../brand/brand.service';
import { ACTIVITY_LOG_STORE, type DojoActivityLogEntry } from './activity-log.store';

export interface ActivityAttributePair {
  readonly key: string;
  readonly value: string;
}

/**
 * ViewModel for `/activity`: reads the abstracted `ACTIVITY_LOG_STORE`, filters by search, severity, and category,
 * and exposes formatting helpers for the User Activity screen.
 */
@Injectable()
export class ActivityPageViewModel {
  private readonly store = inject(ACTIVITY_LOG_STORE);
  private readonly brandService = inject(BrandService);

  readonly home = computed(() => this.brandService.navigation().find((module) => module.id === 'home') ?? null);
  readonly search = signal('');
  readonly sourceModule = signal<string>('all');
  readonly severity = signal<DojoLogSeverity | 'all'>('all');
  readonly category = signal<DojoLogCategory | 'all'>('all');

  readonly totalCount = computed(() => this.store.entries().length);
  readonly availableModules = computed<readonly string[]>(() => {
    const names = new Set<string>();
    for (const entry of this.store.entries()) {
      if (entry.sourceModule) names.add(entry.sourceModule);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  });
  readonly entries = computed(() =>
    this.store.query({
      search: this.search(),
      sourceModule: this.sourceModule() === 'all' ? undefined : this.sourceModule(),
      severity: this.severity(),
      category: this.category(),
    }),
  );

  setSearch(value: string): void {
    this.search.set(value);
  }

  setSourceModule(value: unknown): void {
    if (typeof value === 'string' && value.trim()) {
      this.sourceModule.set(value);
    }
  }

  setSeverity(value: unknown): void {
    if (value === 'all' || value === 'debug' || value === 'info' || value === 'warn' || value === 'error') {
      this.severity.set(value);
    }
  }

  setCategory(value: unknown): void {
    if (value === 'all' || value === 'action' || value === 'result' || value === 'failure' || value === 'system') {
      this.category.set(value);
    }
  }

  clear(): void {
    this.store.clear();
    this.sourceModule.set('all');
  }

  readonly moduleLabel = (value: string): string => (value === 'all' ? 'All modules' : value);

  readonly severityLabel = (value: string): string => {
    switch (value) {
      case 'all':
        return 'All severities';
      case 'debug':
        return 'Debug';
      case 'info':
        return 'Info';
      case 'warn':
        return 'Warning';
      case 'error':
        return 'Error';
      default:
        return value;
    }
  };

  readonly categoryLabel = (value: string): string => {
    switch (value) {
      case 'all':
        return 'All categories';
      case 'action':
        return 'Action';
      case 'result':
        return 'Result';
      case 'failure':
        return 'Failure';
      case 'system':
        return 'System';
      default:
        return value;
    }
  };

  severityVariant(severity: DojoLogSeverity): BadgeVariants['variant'] {
    switch (severity) {
      case 'error':
        return 'destructive';
      case 'warn':
        return 'warning';
      case 'info':
        return 'secondary';
      case 'debug':
        return 'outline';
    }
  }

  formatTimestamp(iso: string): string {
    const parsed = new Date(iso);
    if (Number.isNaN(parsed.getTime())) return iso;
    return parsed.toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  attributePairs(entry: DojoActivityLogEntry): readonly ActivityAttributePair[] {
    return Object.entries(entry.attributes).map(([key, value]) => ({ key, value }));
  }
}
