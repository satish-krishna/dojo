import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject } from '@angular/core';
import { BrandService } from './brand/brand.service';
import { PreferencesService } from './preferences/preferences.service';

/**
 * The console frame around every module: the brand's name and mark, the side menu built from the deployment's module
 * list, and the theme. The theme is the person's choice when they made one and the brand's default otherwise, so a
 * brand that ships light-first is light on a first visit.
 */
@Injectable()
export class AppShellViewModel {
  private readonly document = inject(DOCUMENT);
  private readonly brandService = inject(BrandService);
  private readonly preferences = inject(PreferencesService);

  readonly brand = this.brandService.brand;
  readonly problem = this.brandService.problem;
  readonly navigation = this.brandService.navigation;
  readonly logoMarkUrl = this.brandService.logoMarkUrl;

  readonly isDark = computed(() => (this.preferences.theme() ?? this.brand()?.defaultTheme ?? 'dark') === 'dark');
  readonly themeToggleLabel = computed(() => (this.isDark() ? 'Switch to light theme' : 'Switch to dark theme'));

  constructor() {
    effect(() => {
      this.document.documentElement.classList.toggle('dark', this.isDark());
    });
  }

  toggleTheme(): void {
    this.preferences.setTheme(this.isDark() ? 'light' : 'dark');
  }
}
