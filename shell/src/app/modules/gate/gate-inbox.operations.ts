import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { GateDecideRequest, GateItem } from './gate.models';
import { SAMPLE_GATE_ITEMS } from './gate.sample-fallback';
import { Transport } from '../../transport';

/** What a Gate read returned, and whether it came from a live host or the sample fixtures. */
export interface GateRead<T> {
  readonly data: T;
  readonly isLiveHost: boolean;
}

/**
 * Operations facade for the Gate inbox over jig's transport port: list, get and decide. Submitting stays in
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
    if (this.liveHost === false) return this.samples.find((item) => item.gateItemId === gateItemId) ?? null;
    return firstValueFrom(this.transport.request('gate.get', { gateItemId }));
  }

  async decide(request: GateDecideRequest, decider: { subject: string; name: string }): Promise<GateItem> {
    if (this.liveHost !== false) return firstValueFrom(this.transport.request('gate.decide', request));
    return this.decideSample(request, decider);
  }

  private decideSample(request: GateDecideRequest, decider: { subject: string; name: string }): GateItem {
    const current = this.samples.find((item) => item.gateItemId === request.gateItemId);
    if (!current) throw new Error(`Sample item '${request.gateItemId}' was not found.`);
    if (current.status !== 'awaiting_approval') {
      throw new Error(`Sample item '${request.gateItemId}' is already '${current.status}'.`);
    }
    const now = new Date().toISOString();
    const status = request.decision === 'approve' ? 'applied' : 'declined';
    const next: GateItem = {
      ...current,
      status,
      decidedBySubject: decider.subject,
      decidedByName: decider.name,
      decidedAt: now,
      decisionComment: request.comment,
      auditTrail: [
        ...current.auditTrail,
        {
          auditId: `sample-aud-${current.auditTrail.length + 1}-${current.gateItemId}`,
          gateItemId: current.gateItemId,
          event: request.decision === 'approve' ? 'approved' : 'declined',
          actorSubject: decider.subject,
          actorName: decider.name,
          timestamp: now,
          detail: request.comment,
        },
      ],
    };
    this.samples = this.samples.map((item) => (item.gateItemId === next.gateItemId ? next : item));
    return next;
  }
}
