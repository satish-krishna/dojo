import { expect, type Locator } from '@playwright/test';
import { DojoPage } from './dojo-page.ts';

export interface SettingsFormInput {
  readonly dataDir?: string;
  readonly sidecarUrl?: string;
  readonly workspaceRoot?: string;
  readonly assistantName?: string;
  readonly assistantLaunchCommand?: string;
  readonly workflowEngineMode?: string;
  readonly workflowRemoteUrl?: string;
}

/**
 * Page Object for `/settings`: unified Data folder, host URL, AI assistant launcher presets,
 * workflow engine configuration, and derived Active runtime paths.
 */
export class SettingsPage extends DojoPage {
  get dataDirInput(): Locator {
    return this.page.locator('#settings-data-dir');
  }

  get sidecarUrlInput(): Locator {
    return this.page.locator('#settings-sidecar-url');
  }

  get workspaceRootInput(): Locator {
    return this.page.locator('#settings-workspace-root');
  }

  get assistantNameInput(): Locator {
    return this.page.locator('#settings-assistant-name');
  }

  get assistantCommandInput(): Locator {
    return this.page.locator('#settings-assistant-cmd');
  }

  get workflowModeInput(): Locator {
    return this.page.locator('#settings-wf-mode');
  }

  get workflowRemoteUrlInput(): Locator {
    return this.page.locator('#settings-wf-remote-url');
  }

  get saveButton(): Locator {
    return this.main.getByRole('button', { name: 'Save & apply' });
  }

  get testConnectionButton(): Locator {
    return this.main.getByRole('button', { name: 'Test connection' });
  }

  get resetButton(): Locator {
    return this.main.getByRole('button', { name: 'Reset to defaults' });
  }

  get runtimePathsCard(): Locator {
    return this.main.locator('hlm-card').filter({
      has: this.page.getByRole('heading', { level: 2, name: 'Active runtime paths' }),
    });
  }

  async goto(): Promise<void> {
    await this.gotoPath('/settings');
    await this.expectHeading('Settings');
    await expect(this.runtimePathsCard).toBeVisible();
  }

  async fillForm(values: SettingsFormInput): Promise<void> {
    if (values.dataDir !== undefined) await this.dataDirInput.fill(values.dataDir);
    if (values.sidecarUrl !== undefined) await this.sidecarUrlInput.fill(values.sidecarUrl);
    if (values.workspaceRoot !== undefined) await this.workspaceRootInput.fill(values.workspaceRoot);
    if (values.assistantName !== undefined) await this.assistantNameInput.fill(values.assistantName);
    if (values.assistantLaunchCommand !== undefined) {
      await this.assistantCommandInput.fill(values.assistantLaunchCommand);
    }
    if (values.workflowEngineMode !== undefined) await this.workflowModeInput.fill(values.workflowEngineMode);
    if (values.workflowRemoteUrl !== undefined) await this.workflowRemoteUrlInput.fill(values.workflowRemoteUrl);
  }

  async applyAssistantPreset(name: string): Promise<void> {
    await this.main.getByRole('button', { name, exact: true }).click();
  }

  async save(): Promise<void> {
    await this.saveButton.click();
    await this.expectStatusContaining(/saved/i);
  }

  async resetToDefaults(): Promise<void> {
    await this.resetButton.click();
    await this.expectStatusContaining(/reset to defaults/i);
  }

  async runtimePathValue(label: string | RegExp): Promise<string> {
    const row = this.runtimePathsCard.locator('.settings-page__detail').filter({ hasText: label }).first();
    await expect(row).toBeVisible();
    return (await row.locator('code').innerText()).trim();
  }

  async expectRuntimePathsForDataDir(dataDir: string): Promise<void> {
    const normalized = dataDir.replace(/\/+$/, '');
    await expect
      .poll(() => this.runtimePathValue('Data folder root'))
      .toBe(normalized);
    await expect
      .poll(() => this.runtimePathValue('Agent catalog folder'))
      .toBe(`${normalized}/catalog`);
    await expect
      .poll(() => this.runtimePathValue('Knowledge Base context folder'))
      .toBe(`${normalized}/context`);
    await expect
      .poll(() => this.runtimePathValue('Changes repositories folder'))
      .toBe(`${normalized}/repos`);
    await expect
      .poll(() => this.runtimePathValue(/Workflow engine/))
      .toBe(`${normalized}/workflows`);
  }
}
