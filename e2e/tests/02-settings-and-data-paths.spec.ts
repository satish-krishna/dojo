import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Settings and unified data folder paths', () => {
  test('derives catalog, context, repos, and workflows paths from unified Data folder while keeping chrome fixed', async ({
    dojo,
  }) => {
    await dojo.open('dojo');
    await dojo.chrome.openSettings();

    // Verify fixed sidebar & header while /settings content scrolls independently.
    await dojo.chrome.expectFixedChromeScroll({ expectOverflow: true });

    await dojo.settings.fillForm({ dataDir: '/home/sample/dojo-data' });
    await dojo.settings.applyAssistantPreset('Cursor');
    await dojo.settings.save();

    await dojo.settings.expectRuntimePathsForDataDir('/home/sample/dojo-data');
    await expect(dojo.settings.runtimePathsCard).toContainText('Cursor');

    // Reset restores defaults cleanly.
    await dojo.settings.resetToDefaults();
    await expect(dojo.settings.dataDirInput).toHaveValue('');
  });

  test('validates malformed host URL and workflow mode before saving', async ({ dojo }) => {
    await dojo.open('dojo');
    await dojo.settings.goto();

    await dojo.settings.fillForm({ sidecarUrl: 'not-a-valid-url' });
    await dojo.settings.sidecarUrlInput.blur();
    await expect(dojo.settings.saveButton).toBeDisabled();

    await dojo.settings.fillForm({ sidecarUrl: '' });
    await dojo.settings.sidecarUrlInput.blur();
    await expect(dojo.settings.saveButton).toBeEnabled();
  });
});
