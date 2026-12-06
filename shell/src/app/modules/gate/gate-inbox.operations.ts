import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { GateDecideRequest, GateDecision, GateItem, GateItemStatus } from './gate.models';
import { SAMPLE_GATE_ITEMS } from './gate.sample-fallback';
import { Transport } from '../../transport';

/** What a Gate read returned, and whether it came from a live host or the sample fixtures. */
export interface GateRead<T> {
  readonly data: T;
  readonly isLiveHost: boolean;
}

/**
 * Operations facade for the Gate inbox over jig's transport port: list, get, decide and retry a failed change. Submitting stays in
 * `GateOperations`, which `DOJO_GATED_SAVE` uses on every page; this one loads only with the inbox.
 * Behind the `.NET` Dojo host every call reaches `/api/gate/submissions`. When the first list read fails because no
 * host is running (static previews and the browser gates), reads and decisions switch to clearly marked sample
 * fixtures held in memory, so the inbox still renders and can be exercised. Once a live host has answered, a failed
 * decision is never faked: its error reaches the caller.
 */
@Injectable({ providedIn: 'root' })
export class GateInboxOperations {
  private readonly transport = inject(Transport);
  private liveHost: boolean | null = null;
  private samples: GateItem[] = SAMPLE_GATE_ITEMS.map((item) => ({ ...item }));

  async list(): Promise<GateRead<readonly GateItem[]>> {
    try {
      const items = await firstValueFrom(this.transport.request('gate.list', undefined));
      if (Array.isArray(items)) {
        this.liveHost = true;
        return { data: items, isLiveHost: true };
      }
    } catch (error) {
      if (this.liveHost) throw error;
    }
    this.liveHost = false;
    return { data: [...this.samples], isLiveHost: false };
  }

  async get(gateItemId: string): Promise<GateItem | null> {
    if (this.liveHost === false)
      return this.samples.find((item) => item.gateItemId === gateItemId) ?? null;
    return firstValueFrom(this.transport.request('gate.get', { gateItemId }));
  }

  async decide(
    request: GateDecideRequest,
    decider: { subject: string; name: string },
  ): Promise<GateItem> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('gate.decide', request));
    return this.decideSample(request, decider);
  }

  async retryEffect(gateItemId: string): Promise<GateItem> {
    if (this.liveHost !== false)
      return firstValueFrom(this.transport.request('gate.retryEffect', { gateItemId }));
    const current = this.sample(gateItemId, 'effect_failed');
    const now = new Date().toISOString();
    return this.store({
      ...current,
      status: 'applied',
      effectDispatched: true,
      effectAt: now,
      effectError: null,
      auditTrail: [
        ...current.auditTrail,
        audit(current, 'effect_retry', { subject: 'sample-user', name: 'You (sample)' }, now, null),
        audit(current, 'effect_executed', SAMPLE_DISPATCHER, now, current.effectTarget ?? null),
      ],
    });
  }

  private decideSample(
    request: GateDecideRequest,
    decider: { subject: string; name: string },
  ): GateItem {
    const from: GateItemStatus = request.decision === 'reopen' ? 'declined' : 'awaiting_approval';
    const current = this.sample(
      request.gateItemId,
      from,
      request.decision === 'reopen' ? 'rejected' : undefined,
    );
    if (
      request.revision != null &&
      current.revision != null &&
      request.revision !== current.revision
    ) {
      throw new Error(
        `Sample item '${current.gateItemId}' changed to revision ${current.revision}. Reload it and decide again.`,
      );
    }
    const now = new Date().toISOString();
    const reopening = request.decision === 'reopen';
    const next: GateItem = {
      ...current,
      status: SAMPLE_OUTCOME[request.decision],
      decidedBySubject: reopening ? null : decider.subject,
      decidedByName: reopening ? null : decider.name,
      decidedAt: reopening ? null : now,
      decisionComment: reopening ? null : request.comment,
      decidedRevision: reopening ? null : (current.revision ?? null),
      auditTrail: [
        ...current.auditTrail,
        audit(current, AUDIT_EVENT[request.decision], decider, now, request.comment),
      ],
    };
    return this.store(next);
  }

  private sample(gateItemId: string, ...allowed: (GateItemStatus | undefined)[]): GateItem {
    const current = this.samples.find((item) => item.gateItemId === gateItemId);
    if (!current) throw new Error(`Sample item '${gateItemId}' was not found.`);
    if (!allowed.includes(current.status)) {
      throw new Error(
        `Sample item '${gateItemId}' is '${current.status}', so this step does not apply.`,
      );
    }
    return current;
  }

  private store(next: GateItem): GateItem {
    this.samples = this.samples.map((item) => (item.gateItemId === next.gateItemId ? next : item));
    return next;
  }
}

const SAMPLE_DISPATCHER = { subject: 'system:gate-dispatcher', name: 'Gate dispatcher (sample)' };

const SAMPLE_OUTCOME: Record<GateDecision, GateItemStatus> = {
  approve: 'applied',
  decline: 'declined',
  reject: 'rejected',
  reopen: 'awaiting_approval',
};

const AUDIT_EVENT: Record<GateDecision, string> = {
  approve: 'approved',
  decline: 'declined',
  reject: 'rejected',
  reopen: 'reopened',
};

function audit(
  item: GateItem,
  event: string,
  actor: { subject: string; name: string },
  timestamp: string,
  detail: string | null,
): GateItem['auditTrail'][number] {
  return {
    auditId: `sample-aud-${item.auditTrail.length + 1}-${event}-${item.gateItemId}`,
    gateItemId: item.gateItemId,
    event,
    actorSubject: actor.subject,
    actorName: actor.name,
    timestamp,
    detail,
  };
}
