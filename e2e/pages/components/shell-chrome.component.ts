import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from '../brand.ts';

export interface ScrollGeometry {
  readonly innerHeight: number;
  readonly docScrollHeight: number;
  readonly sidebarTop: number;
  readonly sidebarHeight: number;
  readonly headerTop: number;
  readonly headerHeight: number;
  readonly contentTop: number;
  readonly contentClientHeight: number;
  readonly contentScrollHeight: number;
}

/**
 * Persistent shell chrome component: topbar, theme switcher, sidebar collapse trigger,
 * quick links (`/activity`, `/settings`), and fixed-chrome scroll geometry assertions.
 */
export class ShellChrome {
  constructor(
    private readonly page: Page,
    private readonly getBrand: () => DojoBrand,
  ) {}

  get topbar(): Locator {
    return this.page.locator('header.app__topbar');
  }

  get sidebarContainer(): Locator {
    return this.page.locator('[data-slot="sidebar-container"]');
  }

  get contentArea(): Locator {
    return this.page.locator('.app__content');
  }

  get sidebarTrigger(): Locator {
    return this.topbar.getByRole('button', { name: 'Toggle the side menu' });
  }

  get activityLink(): Locator {
    return this.topbar.getByRole('link', { name: 'User activity' });
  }

  get settingsLink(): Locator {
    return this.topbar.getByRole('link', { name: 'Settings' });
  }

  get themeToggleButton(): Locator {
    return this.topbar.getByRole('button', { name: /Switch to (light|dark) theme/i });
  }

  async expectBrandInTopbar(): Promise<void> {
    const brand = this.getBrand();
    await expect(this.topbar).toContainText(brand.productName);
    await expect(this.topbar).toContainText(brand.flavor);
  }

  async openSettings(): Promise<void> {
    await this.settingsLink.click();
    await expect(this.page).toHaveURL(/\/settings(\?|$)/);
  }

  async openActivity(): Promise<void> {
    await this.activityLink.click();
    await expect(this.page).toHaveURL(/\/activity(\?|$)/);
  }

  async toggleSidebar(): Promise<void> {
    await this.sidebarTrigger.click();
  }

  async currentTheme(): Promise<'dark' | 'light'> {
    const isDark = await this.page.evaluate(() => document.documentElement.classList.contains('dark'));
    return isDark ? 'dark' : 'light';
  }

  async toggleTheme(): Promise<'dark' | 'light'> {
    const before = await this.currentTheme();
    await this.themeToggleButton.click();
    const expected = before === 'dark' ? 'light' : 'dark';
    await expect
      .poll(() => this.currentTheme())
      .toBe(expected);
    return expected;
  }

  async expectTheme(theme: 'dark' | 'light'): Promise<void> {
    await expect
      .poll(() => this.currentTheme())
      .toBe(theme);
  }

  async measureScrollGeometry(): Promise<ScrollGeometry> {
    return this.page.evaluate(() => {
      const sidebar = document.querySelector('[data-slot="sidebar-container"]');
      const header = document.querySelector('header.app__topbar');
      const content = document.querySelector('.app__content');
      return {
        innerHeight: window.innerHeight,
        docScrollHeight: document.documentElement.scrollHeight,
        sidebarTop: Math.round(sidebar?.getBoundingClientRect().top ?? -1),
        sidebarHeight: Math.round(sidebar?.getBoundingClientRect().height ?? -1),
        headerTop: Math.round(header?.getBoundingClientRect().top ?? -1),
        headerHeight: Math.round(header?.getBoundingClientRect().height ?? -1),
        contentTop: Math.round(content?.getBoundingClientRect().top ?? -1),
        contentClientHeight: content?.clientHeight ?? -1,
        contentScrollHeight: content?.scrollHeight ?? -1,
      };
    });
  }

  /**
   * Verifies the fixed-chrome layout invariant:
   * - outer document does not scroll (`docScrollHeight === innerHeight`)
   * - desktop sidebar spans `top: 0` to `innerHeight`
   * - topbar stays pinned at `top: 0`
   * - `.app__content` takes `innerHeight - contentTop` and scrolls independently when taller
   */
  async expectFixedChromeScroll(options: { expectOverflow?: boolean } = {}): Promise<void> {
    const before = await this.measureScrollGeometry();
    expect(before.docScrollHeight).toBe(before.innerHeight);
    expect(before.sidebarTop).toBe(0);
    expect(before.sidebarHeight).toBe(before.innerHeight);
    expect(before.headerTop).toBe(0);
    expect(before.contentClientHeight).toBe(before.innerHeight - before.contentTop);

    if (options.expectOverflow) {
      expect(before.contentScrollHeight).toBeGreaterThan(before.contentClientHeight);
      const afterScroll = await this.page.evaluate(() => {
        const content = document.querySelector('.app__content') as HTMLElement | null;
        const sidebar = document.querySelector('[data-slot="sidebar-container"]');
        const header = document.querySelector('header.app__topbar');
        if (content) content.scrollTop = 200;
        const result = {
          scrollTop: content?.scrollTop ?? 0,
          sidebarTop: Math.round(sidebar?.getBoundingClientRect().top ?? -1),
          headerTop: Math.round(header?.getBoundingClientRect().top ?? -1),
        };
        if (content) content.scrollTop = 0;
        return result;
      });
      expect(afterScroll.scrollTop).toBeGreaterThan(0);
      expect(afterScroll.sidebarTop).toBe(0);
      expect(afterScroll.headerTop).toBe(0);
    }
  }
}
