import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { GateItem } from '../gate/gate.models';
import {
  type CatalogEntryView,
  type CatalogListResponse,
  type CatalogProposalOutcome,
  type CatalogUpstreamCheck,
  type CatalogUpstreamConfig,
  type CatalogUpstreamPull,
  type CatalogUpstreamPullResult,
  catalogParentId,
} from './catalog.models';
import type { CatalogProposalRequest } from './catalog-proposal';
import {
  SAMPLE_CATALOG_ENTRIES,
  SAMPLE_CATALOG_HISTORY,
  SAMPLE_UPSTREAM_CONFIG,
  sampleUpstreamCheck,
} from './catalog.sample-fallback';
import { Transport } from '../../transport';

/** What a catalog list read returned, and whether it came from a live host or the sample fixtures. */
export interface CatalogRead {
  readonly data: CatalogListResponse;
  readonly isLiveHost: boolean;
}

/**
 * Operations facade for the agent catalog over jig's transport port: list the agents, read one, read the Gate items
 * filed under it (its history), propose a change, which the host files as a Gate item, and follow the catalog's upstream,
 * whose pulls the host copies straight in. Behind the `.NET` Dojo host every call reaches `/api/catalog/entries` or
 * `/api/gate/submissions?parentId=`. When the first list read fails because no host is running (static previews and the
 * browser gates), reads switch to clearly marked sample fixtures, so the screens still render and a proposal
 * can be tried in memory. Once a live host has answered, a failed call is never faked: its error reaches the caller.
 */
@Injectable({ providedIn: 'root' })
export class CatalogOperations {
  private readonly transport = inject(Transport);
  private liveHost: boolean | null = null;
  private samples: CatalogEntryView[] = [...SAMPLE_CATALOG_ENTRIES];
  private sampleHistory: GateItem[] = [...SAMPLE_CATALOG_HISTORY];
  private sampleUpstream: CatalogUpstreamConfig | null = SAMPLE_UPSTREAM_CONFIG;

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
      data: { available: true, reason: null, entries: [...this.samples] },
      isLiveHost: false,
    };
  }

  async get(entryId: string): Promise<CatalogEntryView | null> {
    if (this.liveHost === false) return this.samples.find((entry) => entry.id === entryId) ?? null;
    return firstValueFrom(this.transport.request('catalog.get', { entryId }));
  }

  async history(entryId: string): Promise<readonly GateItem[]> {
    const parentId = catalogParentId(entryId);
    if (this.liveHost === false)
      return this.sampleHistory.filter((item) => item.proposal.parentId === parentId);
    return firstValueFrom(this.transport.request('catalog.history', { parentId }));
  }

  async propose(request: CatalogProposalRequest): Promise<CatalogProposalOutcome> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('catalog.propose', request));
    return this.proposeSample(request);
  }

  async upstream(): Promise<CatalogUpstreamConfig | null> {
    if (this.liveHost === false) return this.sampleUpstream;
    return (await firstValueFrom(this.transport.request('catalog.upstream', undefined))).config;
  }

  async saveUpstream(config: CatalogUpstreamConfig): Promise<CatalogUpstreamConfig> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('catalog.saveUpstream', config));
    this.sampleUpstream = config;
    return config;
  }

  async checkUpstream(): Promise<CatalogUpstreamCheck> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('catalog.checkUpstream', undefined));
    return sampleUpstreamCheck(this.sampleUpstream, this.samples);
  }

  /** Copies each difference the upstream has into the catalog; in sample mode the sample agents change in memory. */
  async pullUpstream(): Promise<CatalogUpstreamPullResult> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('catalog.pullUpstream', undefined));
    const check = sampleUpstreamCheck(this.sampleUpstream, this.samples);
    const now = new Date().toISOString();
    const applied: CatalogUpstreamPullResult['applied'][number][] = [];
    for (const change of check.changes.filter((c) => c.blocked === null)) {
      const entry = check.entries[change.id] ?? null;
      const pull: CatalogUpstreamPull = {
        action: change.action,
        version: change.upstreamVersion,
        source: check.source ?? '',
        revision: check.revision ?? '',
        uri: `https://github.com/${this.sampleUpstream?.repository ?? ''}/blob/${check.revision ?? ''}/entries/${change.id}.json`,
        hash: `sha256:sample-${change.id}-${change.upstreamVersion ?? ''}`,
        evidence: null,
        pulledBy: 'You (sample)',
        pulledAt: now,
      };
      const current = this.samples.find((view) => view.id === change.id);
      const next: CatalogEntryView = {
        id: change.id,
        status: change.action === 'retire' ? 'retired' : 'admitted',
        entry: change.action === 'retire' ? (current?.entry ?? null) : entry,
        pending: null,
        gateItemId: current?.gateItemId ?? null,
        gateStatus: current?.gateStatus ?? null,
        pulls: [...(current?.pulls ?? []), pull],
      };
      this.samples = current
        ? this.samples.map((view) => (view.id === change.id ? next : view))
        : [...this.samples, next].sort((x, y) => x.id.localeCompare(y.id));
      applied.push({ id: change.id, action: change.action, version: change.upstreamVersion });
    }
    return {
      source: check.source ?? '',
      revision: check.revision ?? '',
      applied,
      skipped: check.changes.filter((c) => c.blocked !== null),
      problems: check.problems,
    };
  }

  /** The sample proposal: files a waiting Gate item under the agent and marks the agent as waiting on it. */
  private proposeSample(request: CatalogProposalRequest): CatalogProposalOutcome {
    const current = this.samples.find((view) => view.id === request.entryId);
    if (current?.pending) {
      throw new Error(`Sample agent '${request.entryId}' already waits on a change.`);
    }
    const now = new Date().toISOString();
    const gateItemId = `sample-catalog-${this.sampleHistory.length + 1}`;
    const name = request.entry?.name ?? current?.entry?.name ?? request.entryId;
    const title =
      request.action === 'admit'
        ? `Admit agent '${name}' to the catalog`
        : request.action === 'retire'
          ? `Retire agent '${name}' from the catalog`
          : `Update agent '${name}' to ${request.entry?.version ?? ''}`;
    const gateItem: GateItem = {
      gateItemId,
      proposal: {
        moduleId: 'catalog',
        resourceType: 'agent',
        resourceId: request.entryId,
        action:
          request.action === 'admit' ? 'create' : request.action === 'retire' ? 'delete' : 'update',
        title,
        summary: request.note ?? request.entry?.summary ?? '',
        draftRef: `catalog:${request.entryId}:${gateItemId}`,
        draftHash: `sample-hash-${gateItemId}`,
        preview: { format: 'markdown', content: `Sample fixture: ${title}.` },
        contextRefs: null,
        workflowId: null,
        idempotencyKey: `sample-${gateItemId}`,
        evidence: request.evidence,
        parentId: catalogParentId(request.entryId),
      },
      submittedBySubject: 'sample-user',
      submittedByName: 'You (sample)',
      submittedAt: now,
      status: 'awaiting_approval',
      decidedBySubject: null,
      decidedByName: null,
      decidedAt: null,
      decisionComment: null,
      effectDispatched: false,
      auditTrail: [
        {
          auditId: `${gateItemId}-0`,
          gateItemId,
          event: 'submitted',
          actorSubject: 'sample-user',
          actorName: 'You (sample)',
          timestamp: now,
          detail: null,
        },
      ],
    };
    const entry: CatalogEntryView = {
      id: request.entryId,
      status: current?.status === 'admitted' ? 'change_pending' : 'proposed',
      entry: current?.entry ?? null,
      pending: {
        action: request.action,
        entry: request.entry,
        draftRef: gateItem.proposal.draftRef,
        draftHash: gateItem.proposal.draftHash,
        note: request.note,
        proposedBy: 'You (sample)',
        proposedAt: now,
      },
      gateItemId,
      gateStatus: 'awaiting_approval',
    };
    this.samples = current
      ? this.samples.map((view) => (view.id === entry.id ? entry : view))
      : [...this.samples, entry];
    this.sampleHistory = [gateItem, ...this.sampleHistory];
    return { entry, gateItem };
  }
}
