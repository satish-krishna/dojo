import { Injectable, computed, signal } from '@angular/core';
import type { DojoAuthPort, DojoUser } from '@dojo/shell-contract';

/**
 * Auth context (`DOJO_AUTH`). Defaults to pure BFF cookie mode (`getAccessToken()` returns `null`) until the `.NET`
 * Dojo host supplies Keycloak OIDC session identity.
 */
@Injectable({ providedIn: 'root' })
export class ShellAuthService implements DojoAuthPort {
  private readonly currentUser = signal<DojoUser | null>(null);

  readonly user = this.currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this.currentUser() !== null);

  hasScope(scope: string): boolean {
    return this.currentUser()?.scopes.includes(scope) ?? false;
  }

  getAccessToken(): Promise<string | null> {
    return Promise.resolve(null);
  }

  /** Hydrates session identity from the host auth endpoint (or tests). */
  setUser(user: DojoUser | null): void {
    this.currentUser.set(user);
  }
}
