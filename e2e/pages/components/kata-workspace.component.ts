import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Component Page Object wrapping `<kata-changes-screen>` (from `@satish-krishna/kata-runner` 4.8.0)
 * mounted inside `/changes/<repoId>`.
 */
export class KataWorkspaceComponent {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.locator('kata-changes-screen');
  }

  async expectLoaded(): Promise<void> {
    await expect(this.root).toBeVisible();
  }

  async openChange(titleOrSlug: string | RegExp): Promise<void> {
    const item = this.root.getByRole('button', { name: titleOrSlug }).first();
    await expect(item).toBeVisible();
    await item.click();
  }

  async expectChangeVisible(titleOrSlug: string | RegExp): Promise<void> {
    await expect(this.root).toContainText(titleOrSlug);
  }

  async expectChangeAbsent(titleOrSlug: string | RegExp): Promise<void> {
    await expect(this.root).not.toContainText(titleOrSlug);
  }

  async acceptIntent(): Promise<void> {
    await this.root.getByRole('button', { name: /^Accept intent$/i }).click();
    await expect(this.root.getByRole('button', { name: /^Write spec$/i })).toBeVisible();
  }

  async startWriteSpecRun(): Promise<void> {
    await this.root.getByRole('button', { name: /^Write spec$/i }).click();
    const startBtn = this.page.getByRole('button', { name: /^Start run$/i });
    await expect(startBtn).toBeVisible();
    await startBtn.click();
  }

  async answerSelectQuestion(optionLabel: string): Promise<void> {
    const option = this.root.getByRole('button', { name: optionLabel, exact: true }).or(
      this.root.getByLabel(optionLabel),
    );
    await expect(option.first()).toBeVisible();
    await option.first().click();
    const submitBtn = this.root.getByRole('button', { name: /^Send|^Answer|^Submit/i }).first();
    if (await submitBtn.isVisible()) {
      await submitBtn.click();
    }
  }

  async deleteChange(changeTitle: string): Promise<void> {
    const rowButton = this.root.getByRole('button', { name: `Open change ${changeTitle}` }).first();
    await expect(rowButton).toBeVisible();
    await rowButton.hover();
    const deleteBtn = this.root.getByRole('button', { name: `Delete change ${changeTitle}` });
    await expect(deleteBtn).toBeVisible();
    await deleteBtn.click();
    const confirmBtn = this.page.getByRole('button', { name: /^Delete change$/i });
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();
  }
}
