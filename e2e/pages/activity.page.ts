import { expect, type Locator } from '@playwright/test';
import { DojoPage } from './dojo-page.ts';

/**
 * Page Object for `/activity`: in-session OpenTelemetry user activity log, search/select filters,
 * row attribute expansion, and clear action.
 */
export class ActivityPage extends DojoPage {
  get root(): Locator {
    return this.main.locator('section.activity-page');
  }

  get searchInput(): Locator {
    return this.page.locator('#activity-search');
  }

  get clearButton(): Locator {
    return this.root.getByRole('button', { name: 'Clear session log' });
  }

  get rows(): Locator {
    return this.root.locator('tbody tr');
  }

  async goto(): Promise<void> {
    await this.gotoPath('/activity');
    await this.expectHeading('User activity');
  }

  async search(query: string): Promise<void> {
    await this.searchInput.fill(query);
  }

  async selectModule(optionLabel: string): Promise<void> {
    await this.page.locator('#activity-module').click();
    await this.page.getByRole('option', { name: optionLabel, exact: true }).click();
  }

  async selectSeverity(optionLabel: 'All severities' | 'Debug' | 'Info' | 'Warning' | 'Error'): Promise<void> {
    await this.page.locator('#activity-severity').click();
    await this.page.getByRole('option', { name: optionLabel, exact: true }).click();
  }

  async selectCategory(optionLabel: 'All categories' | 'Action' | 'Result' | 'Failure' | 'System'): Promise<void> {
    await this.page.locator('#activity-category').click();
    await this.page.getByRole('option', { name: optionLabel, exact: true }).click();
  }

  async expectEntryContaining(text: string | RegExp): Promise<void> {
    await expect(this.root.getByRole('log', { name: 'Session user activity' })).toContainText(text);
  }

  async expandFirstEntryWithAttributes(): Promise<Locator> {
    const toggle = this.root.locator('tbody button[aria-expanded="false"]').first();
    await expect(toggle).toBeVisible();
    await toggle.click();
    const attrs = this.root.locator('dl.activity-page__attributes').first();
    await expect(attrs).toBeVisible();
    return attrs;
  }

  async clearLog(): Promise<void> {
    await this.clearButton.click();
    await expect(this.root).toContainText('No activity recorded yet');
  }
}
