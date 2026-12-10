import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('User activity OpenTelemetry log and SSE notifications flyout', () => {
  test('records module actions in /activity with filtering and attribute expansion, and surfaces SSE notifications', async ({
    dojo,
    seeder,
  }) => {
    const upstreamDir = seeder.createCatalogUpstreamFolder('notif-upstream', [
      { id: 'notif-agent', name: 'Notif Agent (sample)', version: '1.0.0' },
    ]);

    await dojo.open('dojo');

    // Perform actions across Settings and Catalog to generate OTel activity + SSE notifications.
    await dojo.chrome.openSettings();
    await dojo.settings.applyAssistantPreset('Claude Code');
    await dojo.settings.save();

    await dojo.nav.goTo('catalog');
    await dojo.catalog.upstream.configureFolderUpstream(upstreamDir);
    await dojo.catalog.upstream.check();
    await dojo.catalog.upstream.pull();

    // Verify right-hand notifications flyout received the live event and supports Mark all read / Clear.
    await dojo.notifications.open();
    await dojo.notifications.expectNotificationContaining(/upstream|pull|notif-agent|catalog/i);
    await dojo.notifications.markAllRead();
    await dojo.notifications.clearAll();
    await dojo.notifications.close();

    // Verify /activity captured the session's OpenTelemetry entries, supports filters, expansion, and clear.
    await dojo.chrome.openActivity();
    await dojo.activity.expectEntryContaining(/Save runtime settings|Selected assistant preset/i);

    await dojo.activity.search('Save runtime settings');
    await dojo.activity.expectEntryContaining('Save runtime settings');
    await dojo.activity.search('');

    await dojo.activity.selectCategory('Action');
    const attrs = await dojo.activity.expandFirstEntryWithAttributes();
    await expect(attrs).toBeVisible();

    await dojo.activity.clearLog();
  });
});
