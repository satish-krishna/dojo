import { Injectable, type Signal, computed, inject } from '@angular/core';
import type { DojoBrandModuleMeta, DojoBrandPort, DojoBrandTerms, DojoThemeMode } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { PreferencesService } from '../preferences/preferences.service';

const EMPTY_PRODUCT = { name: '', shortName: '', tagline: '' } as const;
const EMPTY_TERMS: DojoBrandTerms = { gate: '', run: '', approver: '', flavor: '' };

/** Read-only facade exposing the active brand bundle and theme mode through `DOJO_BRAND`. */
@Injectable({ providedIn: 'root' })
export class ShellBrandService implements DojoBrandPort {
  private readonly brandService = inject(BrandService);
  private readonly preferences = inject(PreferencesService);

  readonly product = computed(() => this.brandService.brand()?.product ?? EMPTY_PRODUCT);
  readonly terms = computed<DojoBrandTerms>(() => this.brandService.brand()?.terms ?? EMPTY_TERMS);
  readonly theme = computed<DojoThemeMode>(() =>
    (this.preferences.theme() ?? this.brandService.brand()?.defaultTheme ?? 'dark') === 'dark' ? 'dark' : 'light',
  );

  moduleMeta(moduleId: string): Signal<DojoBrandModuleMeta | null> {
    return computed(() => {
      const entry = this.brandService.navigation().find((m) => m.id === moduleId);
      if (!entry) return null;
      return {
        id: entry.id,
        label: entry.label,
        description: entry.description,
        icon: entry.icon,
        path: entry.path,
      };
    });
  }
}
