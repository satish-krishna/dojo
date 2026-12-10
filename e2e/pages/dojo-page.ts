import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from './brand.ts';

/**
 * Shared base class for all Dojo Page Objects. Holds the Playwright `Page`, active `DojoBrand`,
 * and common navigation, heading, and layout helpers.
 */
export abstract class DojoPage {
  constructor(
    protected readonly page: Page,
    protected readonly getBrand: () => DojoBrand,
    protected readonly getBaseUrl: () => string,
  ) {}

  protected get brand(): DojoBrand {
    return this.getBrand();
  }

  protected get baseUrl(): string {
    return this.getBaseUrl();
  }

  protected get main(): Locator {
    return this.page.locator('main[data-slot="sidebar-inset"]');
  }

  protected get content(): Locator {
    return this.page.locator('.app__content');
  }

  async gotoPath(path: string): Promise<void> {
    const relativeUrl = this.brand.urlFor(path);
    await this.page.goto(`${this.baseUrl}${relativeUrl}`, { waitUntil: 'domcontentloaded' });
    await this.main.waitFor({ state: 'visible' });
  }

  async expectHeading(text: string | RegExp): Promise<void> {
    await expect(this.main.getByRole('heading', { level: 1, name: text })).toBeVisible();
  }

  async expectAlertContaining(text: string | RegExp): Promise<void> {
    await expect(this.main.getByRole('alert').filter({ hasText: text }).first()).toBeVisible();
  }

  async expectStatusContaining(text: string | RegExp): Promise<void> {
    await expect(this.main.getByRole('status').filter({ hasText: text }).first()).toBeVisible();
  }
}
