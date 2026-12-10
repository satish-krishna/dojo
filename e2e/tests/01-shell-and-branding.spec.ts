import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Shell chrome, layout invariants, and white-labelling', () => {
  test('renders default dark engineering brand with fixed sidebar/header and enabled modules', async ({ dojo }) => {
    await dojo.open('dojo');

    await dojo.chrome.expectBrandInTopbar();
    await dojo.nav.expectBrandSummary();
    await dojo.nav.expectVisibleModules(dojo.brand.enabledModuleIds);
    // Standalone /agent-runs was removed in favor of Hoshin SDLC /changes.
    await dojo.nav.expectLabelNotPresent('Agent runs');
    await dojo.home.expectTilesMatchEnabledModules();

    await dojo.chrome.expectTheme('dark');
    await dojo.chrome.expectFixedChromeScroll();

    // Theme toggle persists across navigation.
    await dojo.chrome.toggleTheme();
    await dojo.nav.goTo('gate');
    await dojo.nav.expectActive('gate');
    await dojo.chrome.expectTheme('light');
  });

  test('renders the same build under Harbor Support Desk light brand with its own modules and terms', async ({ dojo }) => {
    await dojo.open('support-example');

    await dojo.chrome.expectBrandInTopbar();
    await dojo.nav.expectBrandSummary();
    await dojo.nav.expectVisibleModules(dojo.brand.enabledModuleIds);
    await dojo.nav.expectLabelNotPresent('Changes');
    await dojo.nav.expectLabelNotPresent('Code');
    await dojo.home.expectTilesMatchEnabledModules();
    await dojo.chrome.expectTheme('light');

    // Opening the Gate module uses the deployment's own label ("Reviews").
    await dojo.nav.goTo('gate');
    await dojo.nav.expectActive('gate');
    await expect(dojo.gate.root).toContainText(dojo.brand.moduleLabel('gate'));
  });

  test('opens mobile sidebar drawer cleanly at narrow viewport', async ({ dojo, page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await dojo.open('dojo');

    await dojo.chrome.toggleSidebar();
    await expect(dojo.nav.linkFor('catalog')).toBeVisible();
    await dojo.nav.goTo('catalog');
    await expect(page).toHaveURL(/\/catalog/);
  });
});
