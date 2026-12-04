import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { DojoGateProposal, DojoGateSubmissionResult } from '@satish-krishna/dojo-shell-contract';
import { Transport } from '../transport';

/** Operations facade for routing gated saves through jig's transport port. */
@Injectable({ providedIn: 'root' })
export class GateOperations {
  private readonly transport = inject(Transport);

  submit(proposal: DojoGateProposal): Observable<DojoGateSubmissionResult> {
    return this.transport.request('gate.submit', proposal);
  }
}
