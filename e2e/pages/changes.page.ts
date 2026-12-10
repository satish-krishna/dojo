import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from './brand.ts';
import { DojoPage } from './dojo-page.ts';
import { KataWorkspaceComponent } from './components/kata-workspace.component.ts';

export interface CloneRepoInput {
  readonly url: string;
  readonly branch?: string;
  readonly name?: string;
  readonly tokenEnv?: string;
}

/**
 * Page Object for `/changes` (Clone a repository + Cloned repositories launcher) and
 * `/changes/<repoId>` (`KataChangesScreen` Hoshin SDLC workspace).
 */
export class ChangesPage extends DojoPage {
  readonly workspace: KataWorkspaceComponent;

  constructor(page: Page, getBrand: () => DojoBrand, getBaseUrl: () => string) {
    super(page, getBrand, getBaseUrl);
    this.workspace = new KataWorkspaceComponent(page);
  }

  get root(): Locator {
    return this.main.locator('section.changes-page');
  }

  get urlInput(): Locator {
    return this.page.locator('#changes-clone-url');
  }

  get branchInput(): Locator {
    return this.page.locator('#changes-clone-branch');
  }

  get nameInput(): Locator {
    return this.page.locator('#changes-clone-name');
  }

  get tokenEnvInput(): Locator {
    return this.page.locator('#changes-clone-token-env');
  }

  get cloneButton(): Locator {
    return this.root.getByRole('button', { name: /^Clone & open$/i });
  }

  async goto(): Promise<void> {
    await this.gotoPath('/changes');
    await expect(this.root).toBeVisible();
  }

  async fillCloneForm(input: CloneRepoInput): Promise<void> {
    await this.urlInput.fill(input.url);
    if (input.branch !== undefined) await this.branchInput.fill(input.branch);
    if (input.name !== undefined) await this.nameInput.fill(input.name);
    if (input.tokenEnv !== undefined) await this.tokenEnvInput.fill(input.tokenEnv);
  }

  async cloneAndOpen(input: CloneRepoInput): Promise<void> {
    await this.fillCloneForm(input);
    await expect(this.cloneButton).toBeEnabled();
    await this.cloneButton.click();
    await expect(this.page).toHaveURL(/\/changes\/[^/?#]+/);
    await this.workspace.expectLoaded();
  }

  async submitCloneExpectingError(input: CloneRepoInput, errorText: string | RegExp): Promise<void> {
    await this.fillCloneForm(input);
    if (await this.cloneButton.isEnabled()) {
      await this.cloneButton.click();
      await this.expectAlertContaining(errorText);
    } else {
      await this.urlInput.blur();
      await expect(this.root.locator('hlm-field-error').filter({ hasText: errorText }).first()).toBeVisible();
    }
  }

  repoRow(idOrName: string): Locator {
    return this.root.locator('.changes-page__repo').filter({ hasText: idOrName }).first();
  }

  async expectClonedRepo(idOrName: string): Promise<void> {
    await expect(this.repoRow(idOrName)).toBeVisible();
  }

  async openClonedRepo(idOrName: string): Promise<void> {
    const row = this.repoRow(idOrName);
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(this.page).toHaveURL(/\/changes\/[^/?#]+/);
    await this.workspace.expectLoaded();
  }
}
