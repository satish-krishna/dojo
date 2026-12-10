import type { Page } from '@playwright/test';
import { DojoBrand } from './brand.ts';
import { NotificationsSheet } from './components/notifications-sheet.component.ts';
import { ShellChrome } from './components/shell-chrome.component.ts';
import { SidebarNav } from './components/sidebar-nav.component.ts';
import { ActivityPage } from './activity.page.ts';
import { CatalogPage } from './catalog.page.ts';
import { ChangesPage } from './changes.page.ts';
import { GatePage } from './gate.page.ts';
import { HomePage } from './home.page.ts';
import { KnowledgePage } from './knowledge.page.ts';
import { SettingsPage } from './settings.page.ts';
import { ShokuninStudioPage } from './shokunin-studio.page.ts';

/**
 * Top-level Page Object facade representing a live Dojo browser session.
 *
 * Exposes persistent shell chrome (`chrome`, `nav`, `notifications`) alongside typed, brand-aware
 * page objects for every route and built-in module.
 */
export class DojoApp {
  private activeBrand: DojoBrand;

  readonly chrome: ShellChrome;
  readonly nav: SidebarNav;
  readonly notifications: NotificationsSheet;

  readonly home: HomePage;
  readonly settings: SettingsPage;
  readonly activity: ActivityPage;
  readonly gate: GatePage;
  readonly catalog: CatalogPage;
  readonly knowledge: KnowledgePage;
  readonly changes: ChangesPage;
  readonly workflows: ShokuninStudioPage;
  readonly statecharts: ShokuninStudioPage;
  readonly entities: ShokuninStudioPage;
  readonly runs: ShokuninStudioPage;

  constructor(
    readonly page: Page,
    private readonly baseUrl: string,
    deployment = 'dojo',
  ) {
    this.activeBrand = DojoBrand.load(deployment);
    const getBrand = () => this.activeBrand;
    const getBaseUrl = () => this.baseUrl;

    this.chrome = new ShellChrome(page, getBrand);
    this.nav = new SidebarNav(page, getBrand);
    this.notifications = new NotificationsSheet(page);

    this.home = new HomePage(page, getBrand, getBaseUrl);
    this.settings = new SettingsPage(page, getBrand, getBaseUrl);
    this.activity = new ActivityPage(page, getBrand, getBaseUrl);
    this.gate = new GatePage(page, getBrand, getBaseUrl);
    this.catalog = new CatalogPage(page, getBrand, getBaseUrl, () => this.gate);
    this.knowledge = new KnowledgePage(page, getBrand, getBaseUrl);
    this.changes = new ChangesPage(page, getBrand, getBaseUrl);
    this.workflows = new ShokuninStudioPage(page, getBrand, getBaseUrl, 'workflows');
    this.statecharts = new ShokuninStudioPage(page, getBrand, getBaseUrl, 'statecharts');
    this.entities = new ShokuninStudioPage(page, getBrand, getBaseUrl, 'entities');
    this.runs = new ShokuninStudioPage(page, getBrand, getBaseUrl, 'runs');
  }

  get brand(): DojoBrand {
    return this.activeBrand;
  }

  async open(deployment = 'dojo'): Promise<void> {
    this.activeBrand = DojoBrand.load(deployment);
    await this.home.goto();
  }

  async switchDeployment(deployment: string): Promise<void> {
    this.activeBrand = DojoBrand.load(deployment);
    await this.home.goto();
  }
}
