import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from './brand.ts';
import { DojoPage } from './dojo-page.ts';

export type ShokuninModuleId = 'workflows' | 'statecharts' | 'entities' | 'runs';

/**
 * Shared Page Object for the four embedded Shokunin Studio screens (`/workflows`, `/statecharts`,
 * `/entities`, `/runs`), resolving titles and gated-save feedback dynamically from `brand.json`.
 */
export class ShokuninStudioPage extends DojoPage {
  constructor(
    page: Page,
    getBrand: () => DojoBrand,
    getBaseUrl: () => string,
    readonly moduleId: ShokuninModuleId,
  ) {
    super(page, getBrand, getBaseUrl);
  }

  get fullbleedRoot(): Locator {
    return this.main.locator('.module-page__fullbleed');
  }

  async goto(): Promise<void> {
    await this.gotoPath(`/${this.moduleId}`);
    await this.expectLoaded();
  }

  async expectLoaded(): Promise<void> {
    await expect(this.fullbleedRoot).toBeVisible();
    await expect
      .poll(async () => this.fullbleedRoot.locator('button, input, textarea, [role="tablist"]').count())
      .toBeGreaterThan(0);
  }

  async createNewWorkflowDraft(displayName: string): Promise<void> {
    const newBtn = this.fullbleedRoot.getByRole('button', { name: /^New$/i }).first();
    await expect(newBtn).toBeVisible();
    await newBtn.click();
    const nameInput = this.fullbleedRoot.getByRole('textbox', { name: 'Workflow Name' });
    await expect(nameInput).toBeVisible();
    await nameInput.fill(displayName);
    await nameInput.blur();
  }

  async clickPublish(): Promise<void> {
    const publishBtn = this.fullbleedRoot.getByRole('button', { name: /^(Approve & )?Publish$/i }).first();
    await expect(publishBtn).toBeVisible();
    await expect(publishBtn).toBeEnabled();
    const submissionPromise = this.page.waitForResponse(
      (res) => res.url().includes('/api/gate/submissions') && res.request().method() === 'POST',
    );
    await publishBtn.click();
    const response = await submissionPromise;
    expect(response.ok(), `Expected gated submission POST to succeed, got ${response.status()}`).toBe(true);
  }

  async expectTextVisible(text: string | RegExp): Promise<void> {
    await expect(this.fullbleedRoot).toContainText(text);
  }
}
