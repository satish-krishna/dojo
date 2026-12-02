import { Injectable, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import { BrandService } from '../brand/brand.service';

/**
 * The frame every module's screens load into: breadcrumbs, the module's heading and its command bar. A module that is
 * not in the deployment's list is not found, even when the shell knows it, because switching modules on is data.
 */
@Injectable()
export class ModulePageViewModel {
  private readonly brandService = inject(BrandService);
  private readonly moduleId = toSignal(inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('module'))));

  readonly home = computed(() => this.brandService.navigation().find((module) => module.id === 'home') ?? null);
  readonly module = computed(
    () => this.brandService.navigation().find((module) => module.id !== 'home' && module.id === this.moduleId()) ?? null,
  );
}
