import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';

export type ThemeChoice = 'light' | 'dark';

const STORAGE_KEY = 'shell.preferences';

interface Preferences {
  theme: ThemeChoice | null;
}

/**
 * The person's own choices, kept in local storage. The theme is null until they pick one, which means "the brand's
 * default theme": the shell asks the brand, not this service, what that default is.
 */
@Injectable({ providedIn: 'root' })
export class PreferencesService {
  private readonly view = inject(DOCUMENT).defaultView;
  private readonly stored = signal<Preferences>(this.read());

  readonly theme = computed(() => this.stored().theme);

  setTheme(theme: ThemeChoice): void {
    const next = { ...this.stored(), theme };
    this.stored.set(next);
    try {
      this.view?.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable. The choice still holds for this session.
    }
  }

  // Reading storage can throw outright when site data is blocked, so the guard is around the access itself.
  private read(): Preferences {
    try {
      const raw = this.view?.localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? (JSON.parse(raw) as Partial<Preferences>) : {};
      return { theme: parsed.theme === 'light' || parsed.theme === 'dark' ? parsed.theme : null };
    } catch {
      return { theme: null };
    }
  }
}
