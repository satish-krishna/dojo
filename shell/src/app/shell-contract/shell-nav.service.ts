import { Injectable, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  createDojoLogger,
  type DojoBreadcrumb,
  type DojoCommandAction,
  type DojoNavIntent,
  type DojoNavPort,
} from '@satish-krishna/dojo-shell-contract';
import { ShellEventBusService } from './shell-event-bus.service';

/**
 * Shell navigation coordinator (`DOJO_NAV`): lets mounted modules project sub-breadcrumbs and page command bar
 * actions into the console frame, and resolves typed cross-module navigation intents.
 */
@Injectable({ providedIn: 'root' })
export class ShellNavService implements DojoNavPort {
  private readonly router = inject(Router);
  private readonly bus = inject(ShellEventBusService);

  private readonly crumbs = signal<readonly DojoBreadcrumb[]>([]);
  private readonly actions = signal<readonly DojoCommandAction[]>([]);

  readonly breadcrumbs = this.crumbs.asReadonly();
  readonly commandBar = this.actions.asReadonly();

  setBreadcrumbs(items: readonly DojoBreadcrumb[]): void {
    this.crumbs.set([...items]);
  }

  setCommandBar(actions: readonly DojoCommandAction[]): void {
    this.actions.set(
      actions.map((action) => ({
        ...action,
        execute: () => {
          const sourceModule = this.activeModuleId();
          createDojoLogger(this.bus, sourceModule).action(`Executed command "${action.label}"`, {
            'ui.command_id': action.id,
          });
          action.execute();
        },
      })),
    );
  }

  resetPageChrome(): void {
    this.crumbs.set([]);
    this.actions.set([]);
  }

  private activeModuleId(): string {
    const path = (this.router.url.split('?')[0] ?? '/').split('#')[0] ?? '/';
    const first = path.split('/').filter(Boolean)[0]?.toLowerCase();
    return first && first !== 'home' ? first : 'shell';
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
