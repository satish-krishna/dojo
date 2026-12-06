import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { GateItem } from '../gate/gate.models';
import { type CatalogEntryView, type CatalogListResponse, catalogParentId } from './catalog.models';
import { SAMPLE_CATALOG_ENTRIES, SAMPLE_CATALOG_HISTORY } from './catalog.sample-fallback';
import { Transport } from '../../transport';

/** What a catalog list read returned, and whether it came from a live host or the sample fixtures. */
export interface CatalogRead {
  readonly data: CatalogListResponse;
  readonly isLiveHost: boolean;
}

/**
 * Operations facade for the agent catalog over jig's transport port: list the agents, read one, and read the Gate items
 * filed under it (its history). Behind the `.NET` Dojo host every call reaches `/api/catalog/entries` or
 * `/api/gate/submissions?parentId=`. When the first list read fails because no host is running (static previews and the
 * browser gates), reads switch to clearly marked sample fixtures, so the screens still render. Once a live host has
 * answered, a failed read is never faked: its error reaches the caller.
 */
@Injectable({ providedIn: 'root' })
export class CatalogOperations {
  private readonly transport = inject(Transport);
  private liveHost: boolean | null = null;

  async list(): Promise<CatalogRead> {
    try {
      const response = await firstValueFrom(this.transport.request('catalog.list', undefined));
      if (response && Array.isArray(response.entries)) {
        this.liveHost = true;
        return { data: response, isLiveHost: true };
      }
    } catch (error) {
      if (this.liveHost) throw error;
    }
    this.liveHost = false;
    return {
      data: { available: true, reason: null, entries: [...SAMPLE_CATALOG_ENTRIES] },
      isLiveHost: false,
    };
  }

  async get(entryId: string): Promise<CatalogEntryView | null> {
    if (this.liveHost === false)
      return SAMPLE_CATALOG_ENTRIES.find((entry) => entry.id === entryId) ?? null;
    return firstValueFrom(this.transport.request('catalog.get', { entryId }));
  }

  async history(entryId: string): Promise<readonly GateItem[]> {
    const parentId = catalogParentId(entryId);
    if (this.liveHost === false)
      return SAMPLE_CATALOG_HISTORY.filter((item) => item.proposal.parentId === parentId);
    return firstValueFrom(this.transport.request('catalog.history', { parentId }));
  }
}
