import { Injectable, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import type { DojoUser } from '@satish-krishna/dojo-shell-contract';
import { Transport } from '../transport';

/** Operations facade for reading authenticated BFF session identity from the Dojo host. */
@Injectable({ providedIn: 'root' })
export class AuthOperations {
  private readonly transport = inject(Transport);

  me(): Observable<DojoUser | null> {
    return this.transport.request('auth.me', undefined);
  }
}
