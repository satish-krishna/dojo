import { Injectable, computed, effect, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import type { DojoCommandAction } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { ShellNavService } from '../shell-contract';

/**
 * The frame every module's screens load into: breadcrumbs (including sub-breadcrumbs projected via `DOJO_NAV`), the
 * module's heading and per-page command bar. A module that is not in the deployment's list is not found, even when
 * the shell knows it, because switching modules on is data.
 */
@Injectable()
export class ModulePageViewModel {
  private readonly brandService = inject(BrandService);
  private readonly nav = inject(ShellNavService);
  private readonly moduleId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('module'))));

  readonly home = computed(() => this.brandService.navigation().find((module) => module.id === 'home') ?? null);
  readonly knowledgeModule = computed(
    () => this.brandService.navigation().find((module) => module.id === 'knowledge') ?? null,
  );
  readonly module = computed(
    () => this.brandService.navigation().find((module) => module.id !== 'home' && module.id === this.moduleId()) ?? null,
  );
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
