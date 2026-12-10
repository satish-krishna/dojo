import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Component Page Object for the Agent Catalog's Upstream sync card (`<app-catalog-upstream>`).
 */
export class CatalogUpstreamCard {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.locator('app-catalog-upstream');
  }

  async configureFolderUpstream(folderPath: string, subDirectory = ''): Promise<void> {
    await this.root.getByRole('button', { name: /Set upstream|Change upstream/i }).click();
    await this.root.getByRole('button', { name: 'Folder', exact: true }).click();
    await this.page.locator('#catalog-upstream-path').fill(folderPath);
    if (subDirectory) {
      await this.page.locator('#catalog-upstream-directory').fill(subDirectory);
    }
    await this.root.getByRole('button', { name: 'Save upstream' }).click();
    await expect(this.root).toContainText('Pulls from');
  }

  async check(): Promise<void> {
    await this.root.getByRole('button', { name: 'Check upstream' }).click();
    await expect(this.root).toContainText('Checked');
  }

  async pull(): Promise<void> {
    const pullBtn = this.root.getByRole('button', { name: /^Pull \d+ change/i });
    await expect(pullBtn).toBeVisible();
    await pullBtn.click();
    await expect(this.root.getByRole('status')).toContainText(/Pulled \d+ from/i);
  }

  async expectDifferenceRow(agentId: string, statusText: string | RegExp): Promise<void> {
    const row = this.root.locator('tbody tr').filter({ hasText: agentId }).first();
    await expect(row).toBeVisible();
    await expect(row).toContainText(statusText);
  }
}
