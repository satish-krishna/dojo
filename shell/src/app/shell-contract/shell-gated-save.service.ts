import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DOJO_EVENT_TOPICS,
  type DojoGateProposal,
  type DojoGateSubmissionResult,
  type DojoGatedSavePort,
} from '@satish-krishna/dojo-shell-contract';
import { GateOperations } from '../operations/gate.operations';
import { ShellBrandService } from './shell-brand.service';
import { ShellEventBusService } from './shell-event-bus.service';

/**
 * Gated-save helper (`DOJO_GATED_SAVE`): sends every mutating proposal through jig's transport seam to the Gate API
 * and publishes a white-labelled event on the in-app event bus so the notifications flyout updates immediately.
 */
@Injectable({ providedIn: 'root' })
export class ShellGatedSaveService implements DojoGatedSavePort {
  private readonly gate = inject(GateOperations);
  private readonly bus = inject(ShellEventBusService);
  private readonly brand = inject(ShellBrandService);

  async submit(proposal: DojoGateProposal): Promise<DojoGateSubmissionResult> {
    const result = await firstValueFrom(this.gate.submit(proposal));
    const gateLabel = this.brand.terms().gate || 'review';
    this.bus.publish({
      type: DOJO_EVENT_TOPICS.gateSubmissionCreated,
      sourceModule: proposal.moduleId,
      payload: {
        gateItemId: result.gateItemId,
        resourceType: proposal.resourceType,
        resourceId: proposal.resourceId,
        status: result.status,
      },
      notification: {
        title: proposal.title,
        detail: `Submitted for ${gateLabel} (${result.gateItemId}).`,
        severity: result.status === 'rejected' ? 'error' : 'waiting',
        actionIntent: { target: 'gate-item', id: result.gateItemId },
      },
    });
    return result;
  }
}
