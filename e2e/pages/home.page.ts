import { expect, type Locator } from '@playwright/test';
import { DojoPage } from './dojo-page.ts';

/**
 * Page Object for the `/` Home screen displaying brand header and enabled module tiles.
 */
export class HomePage extends DojoPage {
  async goto(): Promise<void> {
    await this.gotoPath('/');
    await this.expectLoaded();
  }

  async expectLoaded(): Promise<void> {
    await this.expectHeading(this.brand.productName);
    await expect(this.main).toContainText(this.brand.tagline);
  }

  tileFor(moduleId: string): Locator {
    const label = this.brand.moduleLabel(moduleId);
    return this.main.locator('hlm-card.home__tile').filter({
      has: this.page.getByRole('heading', { level: 2, name: label, exact: true }),
    });
  }

  async openTile(moduleId: string): Promise<void> {
    const label = this.brand.moduleLabel(moduleId);
    await this.main.getByRole('link', { name: `Open ${label}`, exact: true }).click();
  }

  async expectTilesMatchEnabledModules(): Promise<void> {
    const expectedIds = this.brand.enabledModuleIds.filter((id) => id !== 'home');
    await expect(this.main.locator('hlm-card.home__tile')).toHaveCount(expectedIds.length);
    for (const id of expectedIds) {
      await expect(this.tileFor(id)).toBeVisible();
    }
  }
}
