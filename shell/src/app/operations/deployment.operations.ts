import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { Transport } from '../transport';

/**
 * Reads the deployment's configuration through the transport port, so the shell gets its brand the same way over HTTP
 * (a browser, behind the host) and over IPC (a desktop wrapper). It speaks operations, never URLs or command names, and
 * returns what the wire sent unchecked: validating it is the brand service's job.
 *
 * @capability operations.deployment
 * @intent Deployment configuration access that is oblivious to the wire underneath.
 * @reuse Inject DeploymentOperations; copy this shape for each module's own facade.
 */
@Injectable({ providedIn: 'root' })
export class DeploymentOperations {
  private readonly transport = inject(Transport);

  brand(deployment: string | null): Observable<unknown> {
    return this.transport.request('deployment.brand', { deployment });
  }

  modules(deployment: string | null): Observable<unknown> {
    return this.transport.request('deployment.modules', { deployment });
  }
}
