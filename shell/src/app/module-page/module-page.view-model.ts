import { EnvironmentInjector, Injectable, computed, effect, inject, resource } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import type { DojoCommandAction } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { ShellNavService } from '../shell-contract';
import { BUILT_IN_MODULES } from './built-in-modules';

/**
 * The frame every module's screens load into: breadcrumbs (including sub-breadcrumbs projected via `DOJO_NAV`), the
 * module's heading and per-page command bar. A module that is not in the deployment's list is not found, even when
 * the shell knows it, because switching modules on is data.
 */
@Injectable()
export class ModulePageViewModel {
  private readonly brandService = inject(BrandService);
  private readonly nav = inject(ShellNavService);
  private readonly envInjector = inject(EnvironmentInjector);
  private readonly moduleId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('module'))));

  readonly home = computed(() => this.brandService.navigation().find((module) => module.id === 'home') ?? null);
  readonly knowledgeModule = computed(
    () => this.brandService.navigation().find((module) => module.id === 'knowledge') ?? null,
  );
  readonly module = computed(
    () => this.brandService.navigation().find((module) => module.id !== 'home' && module.id === this.moduleId()) ?? null,
  );
  /** The built-in module behind this page, or null for a remote module or one that is not built yet. */
  readonly builtIn = computed(() => {
    const module = this.module();
    return module && !module.remote ? (BUILT_IN_MODULES[module.id] ?? null) : null;
  });
  private readonly loaded = resource({
    params: () => this.builtIn() ?? undefined,
    loader: ({ params }) => params.load(this.envInjector),
  });
  readonly moduleMount = computed(() => (this.loaded.hasValue() ? this.loaded.value() : null));
  readonly moduleComponent = computed(() => this.moduleMount()?.component ?? null);
  readonly moduleLoadFailed = computed(() => this.loaded.status() === 'error');
  readonly breadcrumbs = this.nav.breadcrumbs;
  readonly commandBar = this.nav.commandBar;

  constructor() {
    effect(() => {
      this.moduleId();
      this.nav.resetPageChrome();
    });
  }

  runCommand(action: DojoCommandAction): void {
    action.execute();
  }
}
