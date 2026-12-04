import { Injectable, computed, inject } from '@angular/core';
import { BrandService } from '../brand/brand.service';

/** The home page: the product's own name and tagline, and a tile for every other module the deployment switched on. */
@Injectable()
export class HomeViewModel {
  private readonly brandService = inject(BrandService);

  readonly product = computed(() => this.brandService.brand()?.product ?? null);
  readonly tiles = computed(() => this.brandService.navigation().filter((module) => module.id !== 'home'));
}
