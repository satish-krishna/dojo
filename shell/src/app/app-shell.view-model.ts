import { DOCUMENT } from '@angular/common';
import { Injectable, computed, effect, inject } from '@angular/core';
import { createDojoLogger, type DojoEventSeverity } from '@satish-krishna/dojo-shell-contract';
import type { BadgeVariants } from '@spartan-ng/helm/badge';
import { BrandService } from './brand/brand.service';
import { PreferencesService } from './preferences/preferences.service';
import { ShellEventBusService, ShellNavService, type ShellNotificationItem } from './shell-contract';

/**
 * The console frame around every module: the brand's name and mark, the side menu built from the deployment's module
 * list, the theme, and the notifications flyout fed by the in-app event bus. The theme is the person's choice when
 * they made one and the brand's default otherwise, so a brand that ships light-first is light on a first visit.
 */
@Injectable()
export class AppShellViewModel {
  private readonly document = inject(DOCUMENT);
  private readonly brandService = inject(BrandService);
  private readonly preferences = inject(PreferencesService);
  private readonly eventBus = inject(ShellEventBusService);
  private readonly nav = inject(ShellNavService);
  private readonly logger = createDojoLogger(this.eventBus, 'shell');

  readonly brand = this.brandService.brand;
  readonly problem = this.brandService.problem;
  readonly menu = this.brandService.menu;
  readonly logoMarkUrl = this.brandService.logoMarkUrl;

  readonly notifications = this.eventBus.notifications;
  readonly unreadCount = this.eventBus.unreadCount;
  readonly notificationsLabel = computed(() => {
    const count = this.unreadCount();
    return count > 0 ? `Notifications (${count} unread)` : 'Notifications';
  });

  readonly isDark = computed(() => (this.preferences.theme() ?? this.brand()?.defaultTheme ?? 'dark') === 'dark');
  readonly themeToggleLabel = computed(() => (this.isDark() ? 'Switch to light theme' : 'Switch to dark theme'));

  constructor() {
    effect(() => {
      this.document.documentElement.classList.toggle('dark', this.isDark());
    });
  }

  toggleTheme(): void {
    const next = this.isDark() ? 'light' : 'dark';
    this.preferences.setTheme(next);
    this.logger.action(`Switched theme to ${next}`, { 'ui.theme': next });
  }

  severityVariant(severity: DojoEventSeverity): BadgeVariants['variant'] {
    switch (severity) {
      case 'success':
        return 'success';
      case 'waiting':
        return 'warning';
      case 'error':
        return 'destructive';
      case 'info':
        return 'secondary';
    }
  }

  openNotification(item: ShellNotificationItem): void {
    this.eventBus.markRead(item.id);
    if (item.notification.actionIntent) {
      void this.nav.navigate(item.notification.actionIntent);
    }
  }

  markAllRead(): void {
    this.eventBus.markAllRead();
  }

  clearNotifications(): void {
    this.eventBus.clear();
  }
}
