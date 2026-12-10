import { expect, type Locator } from '@playwright/test';
import { DojoPage } from './dojo-page.ts';

export type GateFilterLabel = 'Waiting' | 'Decided' | 'All';

/**
 * Page Object for `/gate` and `/gate/<itemId>` (resolved dynamically via `brand.json`,
 * e.g. "Gate" in Dojo or "Reviews" in Harbor Support Desk).
 */
export class GatePage extends DojoPage {
  get root(): Locator {
    return this.main.locator('section.gate-inbox');
  }

  get commentTextarea(): Locator {
    return this.page.locator('#gate-decision-comment');
  }

  get auditTrailCard(): Locator {
    return this.root.locator('hlm-card').filter({
      has: this.page.getByRole('heading', { level: 3, name: 'Audit trail' }),
    });
  }

  get previewCard(): Locator {
    return this.root.locator('hlm-card').filter({
      has: this.page.getByRole('heading', { level: 3, name: 'Preview' }),
    });
  }

  async goto(): Promise<void> {
    await this.gotoPath('/gate');
    await expect(this.root).toBeVisible();
  }

  async filterBy(label: GateFilterLabel): Promise<void> {
    const group = this.root.getByRole('group', { name: new RegExp(`^Filter ${this.brand.moduleLabel('gate')}$`, 'i') });
    await group.getByRole('button', { name: new RegExp(`^${label}`, 'i') }).click();
  }

  async openItemByTitle(title: string | RegExp): Promise<void> {
    const btn = this.root.locator('button.gate-inbox__open').filter({ hasText: title }).first();
    await expect(btn).toBeVisible();
    await btn.click();
    await expect(this.previewCard).toBeVisible();
  }

  async backToInbox(): Promise<void> {
    await this.root.getByRole('button', { name: new RegExp(`Back to ${this.brand.moduleLabel('gate')}`, 'i') }).click();
    await expect(this.root.getByRole('heading', { level: 2, name: /inbox$/i })).toBeVisible();
  }

  async expectPreviewContains(text: string | RegExp): Promise<void> {
    await expect(this.previewCard).toContainText(text);
  }

  async expectItemStatus(status: string | RegExp): Promise<void> {
    const headerCard = this.root.locator('hlm-card').first();
    await expect(headerCard.locator('[hlmBadge]').first()).toHaveText(status);
  }

  async expectDeclineWithoutCommentBlocked(): Promise<void> {
    await this.commentTextarea.fill('');
    await this.root.getByRole('button', { name: /^Send back/i }).click();
    await expect(this.root.locator('hlm-field-error')).toBeVisible();
  }

  async approve(comment?: string): Promise<void> {
    if (comment !== undefined) {
      await this.commentTextarea.fill(comment);
    }
    const approveBtn = this.root.getByRole('button', { name: /^Approve/i });
    await expect(approveBtn).toBeEnabled();
    await approveBtn.click();
    await expect(this.root.locator('hlm-card').first()).toContainText(/Applied/i, { timeout: 30_000 });
  }

  async sendBack(comment: string): Promise<void> {
    await this.commentTextarea.fill(comment);
    await this.root.getByRole('button', { name: /^Send back/i }).click();
    await expect(this.root.locator('hlm-card').first()).toContainText(/Sent back|Declined/i);
  }

  async reject(comment: string): Promise<void> {
    await this.commentTextarea.fill(comment);
    await this.root.getByRole('button', { name: /^Reject/i }).click();
    await expect(this.root.locator('hlm-card').first()).toContainText(/Rejected/i);
  }

  async reopen(comment: string): Promise<void> {
    await this.commentTextarea.fill(comment);
    await this.root.getByRole('button', { name: /^Reopen/i }).click();
    await expect(this.root.locator('hlm-card').first()).toContainText(/Waiting/i);
  }

  async expectAuditEntryContaining(text: string | RegExp): Promise<void> {
    await expect(this.auditTrailCard).toContainText(text);
  }
}
