import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import type { DojoAuthPort, DojoUser } from '@satish-krishna/dojo-shell-contract';
import { AuthOperations } from '../operations/auth.operations';

/**
 * Auth context (`DOJO_AUTH`). Defaults to pure BFF cookie mode (`getAccessToken()` returns `null`) and hydrates
 * session identity from `/api/auth/me` via `AuthOperations` when running behind the `.NET` Dojo host.
 */
@Injectable({ providedIn: 'root' })
export class ShellAuthService implements DojoAuthPort {
  private readonly authOps = inject(AuthOperations);
  private readonly currentUser = signal<DojoUser | null>(null);

  readonly user = this.currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this.currentUser() !== null);

  hasScope(scope: string): boolean {
    return this.currentUser()?.scopes.includes(scope) ?? false;
  }

  getAccessToken(): Promise<string | null> {
    return Promise.resolve(null);
  }

  /**
   * Hydrates session identity from the host BFF endpoint; falls back quietly to anonymous when standalone.
   * Returns `true` when the live host responded and `false` in host-offline previews.
   */
  async hydrate(): Promise<boolean> {
    try {
      const identity = await firstValueFrom(this.authOps.me());
      this.currentUser.set(identity ?? null);
      return true;
    } catch {
      this.currentUser.set(null);
      return false;
    }
  }

  /** Sets session identity directly (primarily for tests and local harnesses). */
  setUser(user: DojoUser | null): void {
    this.currentUser.set(user);
  }
}
