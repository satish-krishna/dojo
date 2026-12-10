import { expect, type Locator, type Page } from '@playwright/test';

/**
 * Right-hand Notifications sheet driven by the shell event bus and `/api/events` SSE relay.
 */
export class NotificationsSheet {
  constructor(private readonly page: Page) {}

  get triggerButton(): Locator {
    return this.page.locator('header.app__topbar').getByRole('button', { name: /Notifications/i });
  }

  get dialog(): Locator {
    return this.page
      .locator('hlm-sheet-content')
      .filter({ has: this.page.getByRole('heading', { name: 'Notifications' }) });
  }

  async open(): Promise<void> {
    if (!(await this.dialog.isVisible())) {
      await this.triggerButton.click();
      await expect(this.dialog).toBeVisible();
    }
  }

  async close(): Promise<void> {
    if (await this.dialog.isVisible()) {
      await this.page.keyboard.press('Escape');
      await expect(this.dialog).toBeHidden();
    }
  }

  async expectUnreadBadge(count: number): Promise<void> {
    await this.open();
    if (count === 0) {
      await expect(this.dialog.locator('.app__sheet-title-row [hlmBadge]')).toHaveCount(0);
    } else {
      await expect(this.dialog.locator('.app__sheet-title-row')).toContainText(String(count));
    }
  }

  async expectNotificationContaining(text: string | RegExp): Promise<void> {
    await this.open();
    await expect(this.dialog.locator('.app__notifications')).toContainText(text);
  }

  async clickActionOnNotification(text: string | RegExp, actionLabel: 'Open' | 'Acknowledge' = 'Open'): Promise<void> {
    await this.open();
    const card = this.dialog.locator('.app__notifications hlm-card').filter({ hasText: text }).first();
    await expect(card).toBeVisible();
    await card.getByRole('button', { name: actionLabel }).click();
  }

  async markAllRead(): Promise<void> {
    await this.open();
    await this.dialog.getByRole('button', { name: 'Mark all read' }).click();
  }

  async clearAll(): Promise<void> {
    await this.open();
    await this.dialog.getByRole('button', { name: 'Clear' }).click();
    await expect(this.dialog).toContainText('No notifications yet.');
  }
}
