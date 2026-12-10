import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from '../brand.ts';

/**
 * Brand-aware left sidebar navigation component. Resolves every module link using the active
 * deployment's `brand.json` labels so tests stay white-label agnostic.
 */
export class SidebarNav {
  constructor(
    private readonly page: Page,
    private readonly getBrand: () => DojoBrand,
  ) {}

  get root(): Locator {
    return this.page.locator('[data-slot="sidebar-container"], [data-slot="sidebar"][data-mobile="true"]').first();
  }

  linkFor(moduleId: string): Locator {
    const label = this.getBrand().moduleLabel(moduleId);
    return this.root.getByRole('link', { name: label, exact: true });
  }

  async goTo(moduleId: string): Promise<void> {
    const expectedPath = this.getBrand().modulePath(moduleId);
    await this.linkFor(moduleId).click();
    if (expectedPath === '/') {
      await expect(this.page).toHaveURL(/\/(\?.*)?$/);
    } else {
      const escaped = expectedPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await expect(this.page).toHaveURL(new RegExp(`${escaped}(/|\\?|$)`));
    }
  }

  async expectActive(moduleId: string): Promise<void> {
    await expect(this.linkFor(moduleId)).toHaveAttribute('aria-current', 'page');
  }

  async expectBrandSummary(): Promise<void> {
    const brand = this.getBrand();
    await expect(this.root).toContainText(brand.shortName);
    await expect(this.root).toContainText(brand.tagline);
  }

  async expectVisibleModules(moduleIds: readonly string[]): Promise<void> {
    for (const id of moduleIds) {
      await expect(this.linkFor(id)).toBeVisible();
    }
  }

  async expectLabelNotPresent(label: string): Promise<void> {
    await expect(this.root.getByRole('link', { name: label, exact: true })).toHaveCount(0);
  }
}
