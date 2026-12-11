import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Component Page Object wrapping `<kata-changes-screen>` (from `@satish-krishna/kata-runner` 4.9.0)
 * mounted inside `/changes/<repoId>`.
 */
export class KataWorkspaceComponent {
  constructor(private readonly page: Page) {}

  get root(): Locator {
    return this.page.locator('kata-changes-screen');
  }

  get jiraDialog(): Locator {
    return this.page.locator('hlm-dialog-content[data-jira-dialog]');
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

  async expectJiraHiddenOnChange(): Promise<void> {
    await expect(this.root.locator('[data-ticket]')).toHaveCount(0);
    await expect(this.root.locator('[data-move-ticket]')).toHaveCount(0);
  }

  async configureJira(options: {
    enabled: boolean;
    email?: string;
    system?: string;
    host?: string;
    project?: string;
    token?: string;
  }): Promise<void> {
    const trigger = this.root.locator('[data-jira-settings]');
    await expect(trigger).toBeVisible();
    await trigger.click();
    await expect(this.jiraDialog).toBeVisible();

    const toggle = this.jiraDialog.getByRole('switch', { name: 'Use Jira' });
    const checked = (await toggle.getAttribute('aria-checked')) === 'true';
    if (checked !== options.enabled) {
      await toggle.click();
    }

    if (options.email !== undefined) {
      await this.jiraDialog.getByLabel('Atlassian email').fill(options.email);
    }

    if (options.enabled && options.system) {
      if (options.host !== undefined) {
        await this.jiraDialog.getByLabel(`Jira site for ${options.system}`).fill(options.host);
      }
      if (options.project !== undefined) {
        await this.jiraDialog.getByLabel(`Project key for ${options.system}`).fill(options.project);
      }
      if (options.token !== undefined) {
        await this.jiraDialog.getByLabel(`Token for ${options.system}`).fill(options.token);
      }
    }

    await this.jiraDialog.locator('[data-jira-save]').click();
    await expect(this.jiraDialog).toBeHidden();
  }

  async testJiraConnection(system: string): Promise<void> {
    await this.root.locator('[data-jira-settings]').click();
    await expect(this.jiraDialog).toBeVisible();
    const row = this.jiraDialog.locator('[data-jira-site]').filter({ hasText: system });
    const testBtn = row.getByRole('button', { name: /^Test$/i });
    await expect(testBtn).toBeVisible();
    await testBtn.click();
    await this.jiraDialog.getByRole('button', { name: /^Cancel$/i }).click();
    await expect(this.jiraDialog).toBeHidden();
  }

  async expectTicketChip(key: string, status: string | RegExp): Promise<void> {
    await expect(this.root.locator('[data-ticket]')).toHaveText(key);
    await expect(this.root.locator('[data-ticket-status]')).toContainText(status);
  }

  async moveTicketTo(targetStatus: string): Promise<void> {
    await this.root.locator('[data-move-ticket]').click();
    const movesStrip = this.root.locator('[data-moves]');
    await expect(movesStrip).toBeVisible();
    const moveBtn = movesStrip.locator('[data-move]').filter({ hasText: targetStatus }).first();
    await expect(moveBtn).toBeVisible();
    await moveBtn.click();
    await expect(this.root.locator('[data-ticket-status]')).toContainText(targetStatus);
  }

  async lookUpNewChangeTicket(system: string, ticketKey: string): Promise<Locator> {
    await this.root.getByRole('button', { name: `New change in ${system}` }).click();
    const ticketInput = this.root.getByLabel('Jira ticket');
    await expect(ticketInput).toBeVisible();
    await ticketInput.fill(ticketKey);
    await this.root.locator('[data-look-up-ticket]').click();
    const preview = this.root.locator('[data-ticket-preview]');
    await expect(preview).toBeVisible();
    return preview;
  }
}
