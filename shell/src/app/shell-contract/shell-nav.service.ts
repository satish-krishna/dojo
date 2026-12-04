import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import type { DojoBreadcrumb, DojoCommandAction, DojoNavIntent, DojoNavPort } from '@satish-krishna/dojo-shell-contract';

/**
 * Shell navigation coordinator (`DOJO_NAV`): lets mounted modules project sub-breadcrumbs and page command bar
 * actions into the console frame, and resolves typed cross-module navigation intents.
 */
@Injectable({ providedIn: 'root' })
export class ShellNavService implements DojoNavPort {
  private readonly router = inject(Router);

  private readonly crumbs = signal<readonly DojoBreadcrumb[]>([]);
  private readonly actions = signal<readonly DojoCommandAction[]>([]);

  readonly breadcrumbs = this.crumbs.asReadonly();
  readonly commandBar = this.actions.asReadonly();

  setBreadcrumbs(items: readonly DojoBreadcrumb[]): void {
    this.crumbs.set([...items]);
  }

  setCommandBar(actions: readonly DojoCommandAction[]): void {
    this.actions.set([...actions]);
  }

  resetPageChrome(): void {
    this.crumbs.set([]);
    this.actions.set([]);
  }

  navigate(intent: DojoNavIntent): Promise<boolean> {
    switch (intent.target) {
      case 'home':
        return this.router.navigate(['/']);
      case 'gate-item':
        return this.router.navigate(intent.id ? ['/gate', intent.id] : ['/gate']);
      case 'run':
        return this.router.navigate(intent.id ? ['/runs', intent.id] : ['/runs']);
      case 'catalog-agent':
        return this.router.navigate(intent.id ? ['/catalog', intent.id] : ['/catalog']);
      case 'module': {
        if (!intent.moduleId) return Promise.resolve(false);
        const extra = intent.path ? intent.path.split('/').filter(Boolean) : [];
        return this.router.navigate(['/', intent.moduleId, ...extra]);
      }
    }
  }
}
