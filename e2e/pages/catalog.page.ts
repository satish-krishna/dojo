import { expect, type Locator, type Page } from '@playwright/test';
import type { DojoBrand } from './brand.ts';
import { DojoPage } from './dojo-page.ts';
import { CatalogUpstreamCard } from './components/catalog-upstream.component.ts';
import type { GatePage } from './gate.page.ts';

export interface AgentProposalInput {
  readonly entryJson?: string;
  readonly note?: string;
  readonly evidence?: string;
}

/**
 * Page Object for `/catalog` and `/catalog/<agentId>`.
 * Fluent Gate hand-off methods return the shared `GatePage` instance.
 */
export class CatalogPage extends DojoPage {
  readonly upstream: CatalogUpstreamCard;

  constructor(
    page: Page,
    getBrand: () => DojoBrand,
    getBaseUrl: () => string,
    private readonly getGatePage: () => GatePage,
  ) {
    super(page, getBrand, getBaseUrl);
    this.upstream = new CatalogUpstreamCard(page);
  }

  get root(): Locator {
    return this.main.locator('section.catalog-page');
  }

  async goto(): Promise<void> {
    await this.gotoPath('/catalog');
    await expect(this.root).toBeVisible();
  }

  async filterBy(label: string): Promise<void> {
    const group = this.root.getByRole('group', {
      name: new RegExp(`^Filter ${this.brand.moduleLabel('catalog')}$`, 'i'),
    });
    await group.getByRole('button', { name: new RegExp(`^${label}`, 'i') }).click();
  }

  rowForAgent(idOrName: string): Locator {
    return this.root.locator('tbody tr').filter({ hasText: idOrName }).first();
  }

  async expectAgentRowStatus(idOrName: string, status: string | RegExp): Promise<void> {
    const row = this.rowForAgent(idOrName);
    await expect(row).toBeVisible();
    await expect(row).toContainText(status);
  }

  async openAgent(idOrName: string): Promise<void> {
    const row = this.rowForAgent(idOrName);
    await expect(row).toBeVisible();
    await row.locator('button.catalog-page__open').click();
    await expect(
      this.root.getByRole('button', { name: new RegExp(`Back to ${this.brand.moduleLabel('catalog')}`, 'i') }),
    ).toBeVisible();
  }

  async backToList(): Promise<void> {
    await this.root
      .getByRole('button', { name: new RegExp(`Back to ${this.brand.moduleLabel('catalog')}`, 'i') })
      .click();
    await expect(this.root.getByRole('heading', { level: 2, name: 'Agents' })).toBeVisible();
  }

  async proposeNewAgent(input: AgentProposalInput & { readonly entryJson: string }): Promise<void> {
    await this.root.getByRole('button', { name: 'Propose a new agent' }).click();
    await this.fillAndSubmitProposal(input);
  }

  async proposeUpdate(input: AgentProposalInput & { readonly entryJson: string }): Promise<void> {
    await this.root.getByRole('button', { name: /Propose an update/i }).click();
    await this.fillAndSubmitProposal(input);
  }

  async proposeRetire(note: string, evidence?: string): Promise<void> {
    await this.root.getByRole('button', { name: /Propose retirement|Retire/i }).click();
    await this.fillAndSubmitProposal({ note, evidence });
  }

  private async fillAndSubmitProposal(input: AgentProposalInput): Promise<void> {
    if (input.entryJson !== undefined) {
      await this.page.locator('#catalog-proposal-entry').fill(input.entryJson);
    }
    if (input.note !== undefined) {
      await this.page.locator('#catalog-proposal-note').fill(input.note);
    }
    if (input.evidence !== undefined) {
      await this.page.locator('#catalog-proposal-evidence').fill(input.evidence);
    }
    await this.root.getByRole('button', { name: new RegExp(`Send to ${this.brand.moduleLabel('gate')}`, 'i') }).click();
    await expect(
      this.root.getByRole('button', { name: new RegExp(`Open in ${this.brand.moduleLabel('gate')}`, 'i') }).first(),
    ).toBeVisible();
  }

  async openInGate(): Promise<GatePage> {
    await this.root
      .getByRole('button', { name: new RegExp(`Open in ${this.brand.moduleLabel('gate')}`, 'i') })
      .first()
      .click();
    await expect(this.page).toHaveURL(/\/gate\//);
    const gate = this.getGatePage();
    await expect(gate.previewCard).toBeVisible();
    return gate;
  }

  async expectDetailStatus(status: string | RegExp): Promise<void> {
    await expect(this.root.locator('hlm-card').first()).toContainText(status);
  }
}
