import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  DOJO_EVENT_TOPICS,
  createDojoLogger,
  type DojoGateProposal,
  type DojoGateSubmissionResult,
  type DojoGatedSavePort,
} from '@satish-krishna/dojo-shell-contract';
import { GateOperations } from '../operations/gate.operations';
import { ShellBrandService } from './shell-brand.service';
import { ShellEventBusService } from './shell-event-bus.service';

/**
 * Gated-save helper (`DOJO_GATED_SAVE`): sends every mutating proposal through jig's transport seam to the Gate API,
 * logs the action/result/failure to the in-process activity log, and publishes a white-labelled event on the in-app
 * event bus so the notifications flyout updates immediately.
 */
@Injectable({ providedIn: 'root' })
export class ShellGatedSaveService implements DojoGatedSavePort {
  private readonly gate = inject(GateOperations);
  private readonly bus = inject(ShellEventBusService);
  private readonly brand = inject(ShellBrandService);

  async submit(proposal: DojoGateProposal): Promise<DojoGateSubmissionResult> {
    const logger = createDojoLogger(this.bus, proposal.moduleId);
    const gateLabel = this.brand.terms().gate || 'review';
    logger.action(`Submitting "${proposal.title}" for ${gateLabel}`, {
      'gate.resource_type': proposal.resourceType,
      'gate.resource_id': proposal.resourceId,
      'gate.action': proposal.action,
    });

    try {
      const result = await firstValueFrom(this.gate.submit(proposal));
      logger.result(`Submitted "${proposal.title}" to ${gateLabel} (${result.gateItemId})`, {
        'gate.item_id': result.gateItemId,
        'gate.status': result.status,
      });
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
    } catch (error) {
      logger.failure(`Failed to submit "${proposal.title}" for ${gateLabel}`, error, {
        'gate.resource_type': proposal.resourceType,
        'gate.resource_id': proposal.resourceId,
      });
      throw error;
    }
  }
}
