import { expect, type Locator } from '@playwright/test';
import { DojoPage } from './dojo-page.ts';

export type KnowledgeTab = 'docs' | 'systems' | 'explore' | 'articles';

export interface KnowledgeRepoSourceInput {
  readonly systemId: string;
  readonly name: string;
  readonly owner?: string;
  readonly domain?: string;
  readonly repoUrl: string;
  readonly branch?: string;
}

/**
 * Page Object for `/knowledge`: Context Docs & Diagrams (Markdown + Mermaid), Systems,
 * Cross-System Explorer, Focus mode, and runtime Knowledge Base source registration.
 */
export class KnowledgePage extends DojoPage {
  get root(): Locator {
    return this.main.locator('section.knowledge-workspace');
  }

  async goto(): Promise<void> {
    await this.gotoPath('/knowledge');
    await expect(this.root).toBeVisible();
  }

  async switchTab(tab: KnowledgeTab): Promise<void> {
    const labelMap: Record<KnowledgeTab, RegExp> = {
      docs: /^Docs & Diagrams$/i,
      systems: /^Systems\s*\(\d+\)$/i,
      explore: /^Explorer$/i,
      articles: /^Articles$/i,
    };
    await this.root.getByRole('tab', { name: labelMap[tab] }).click();
  }

  async selectSystem(nameSubstring: string): Promise<void> {
    await this.page.locator('#kb-system-picker').click();
    await this.page.getByRole('option', { name: new RegExp(nameSubstring, 'i') }).first().click();
  }

  async selectDoc(labelOrFile: string): Promise<void> {
    const nav = this.root.getByRole('navigation', { name: 'System context documents' });
    await nav.getByRole('button', { name: new RegExp(labelOrFile, 'i') }).first().click();
  }

  async expectMermaidSvgVisible(): Promise<void> {
    await expect(
      this.root.locator('[role="tabpanel"]:not([hidden]) .mermaid-diagram__canvas svg').first(),
    ).toBeVisible({ timeout: 20_000 });
  }

  async toggleFocusMode(): Promise<void> {
    const btn = this.root.getByRole('button', { name: /Focus view|Exit focus/i });
    await btn.click();
  }

  async expectFocusMode(active: boolean): Promise<void> {
    if (active) {
      await expect(this.root.locator('header.knowledge-workspace__strip')).toHaveCount(0);
      await expect(this.root.getByRole('button', { name: 'Exit focus' })).toBeVisible();
    } else {
      await expect(this.root.locator('header.knowledge-workspace__strip')).toBeVisible();
    }
  }

  async searchCrossSystem(query: string): Promise<void> {
    await this.switchTab('explore');
    await this.page.locator('#kb-cross-search').fill(query);
  }

  async addRepositorySource(input: KnowledgeRepoSourceInput): Promise<void> {
    await this.switchTab('systems');
    await this.root.getByRole('button', { name: 'Add KB source' }).click();

    const dialog = this.page.locator('hlm-dialog-content').filter({
      has: this.page.getByRole('heading', { name: /Add or configure Knowledge Base source/i }),
    });
    await expect(dialog).toBeVisible();

    await dialog.locator('#kb-src-id').fill(input.systemId);
    await dialog.locator('#kb-src-name').fill(input.name);
    if (input.owner) await dialog.locator('#kb-src-owner').fill(input.owner);
    if (input.domain) await dialog.locator('#kb-src-domain').fill(input.domain);

    await dialog.locator('#kb-src-type').click();
    await this.page.getByRole('option', { name: /Git repository/i }).click();

    await dialog.locator('#kb-src-location').fill(input.repoUrl);
    if (input.branch) {
      await dialog.locator('#kb-src-branch').fill(input.branch);
    }

    await dialog.getByRole('button', { name: 'Save source' }).click();
    await expect(dialog).toBeHidden({ timeout: 25_000 });
  }

  async pullLatestForSelectedSystem(): Promise<void> {
    const pullBtn = this.root.getByRole('button', { name: /^Pull latest$/i });
    await expect(pullBtn).toBeVisible();
    await pullBtn.click();
    await expect(this.root).toContainText(/Pulled|Synced|cloned|updated|Read .+ from the repository/i, {
      timeout: 25_000,
    });
  }

  async expectSystemListed(nameOrId: string): Promise<void> {
    await this.switchTab('systems');
    await expect(this.root.locator('tbody tr').filter({ hasText: nameOrId }).first()).toBeVisible();
  }
}
