import { readFileSync } from 'node:fs';
import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Changes (Hoshin SDLC) repository cloning and Kata 4.9.0 workspace', () => {
  test('clones a user-supplied Git URL into <dataDir>/repos/<repoId>/, validates bad URLs, and drives Hoshin SDLC + delete', async ({
    dojo,
    host,
    seeder,
    allowExpectedFailure,
  }) => {
    allowExpectedFailure(/status of (400|409)/i);
    const sampleRepo = seeder.createGitRepo('sample-service');

    await dojo.open('dojo');
    await dojo.nav.goTo('changes');

    // 1. Refuse URLs with embedded credentials before cloning anything.
    await dojo.changes.submitCloneExpectingError(
      { url: 'https://user:secret@example.com/org/private.git' },
      /credential|user/i,
    );

    // 2. Clone the fictional Git repository into <dataDir>/repos/sample-service/ and open it.
    await dojo.changes.cloneAndOpen({ url: sampleRepo.fileUrl, name: 'sample-service' });
    await expect.poll(() => host.repoExists('sample-service', '.git')).toBe(true);

    // 3. Inside KataChangesScreen (backed by fake-kata-e2e.mjs), open the change, accept intent, and run Write spec (ask_user).
    await dojo.changes.workspace.expectChangeVisible('Add fictional health probe endpoint');
    await dojo.changes.workspace.openChange(/Add fictional health probe endpoint/i);
    await dojo.changes.workspace.acceptIntent();
    await dojo.changes.workspace.startWriteSpecRun();

    // Wait for the live ask_user prompt emitted over SSE by fake-kata-e2e.mjs and answer it.
    await expect(dojo.changes.workspace.root).toContainText('Which HTTP path should the fictional health probe use?');
    await dojo.changes.workspace.answerSelectQuestion('/healthz');
    await expect(dojo.changes.workspace.root).toContainText('Completed fictional E2E Hoshin run.');

    // 4. Exercise Kata pre-build change deletion directly from the workspace.
    await dojo.changes.workspace.deleteChange('Add fictional health probe endpoint');
    await dojo.changes.workspace.expectChangeAbsent('Add fictional health probe endpoint');

    // 5. Return to /changes launcher and verify the cloned repo is listed and duplicate clone is refused.
    await dojo.changes.goto();
    await dojo.changes.expectClonedRepo('sample-service');
    await dojo.changes.submitCloneExpectingError(
      { url: sampleRepo.fileUrl, name: 'sample-service' },
      /already exists|already cloned/i,
    );
  });

  test('supports Kata 4.9.0 optional Jira integration: hidden when off, settings dialog, ticket chip + Move ticket, and New change lookup', async ({
    dojo,
    host,
    seeder,
  }) => {
    const sampleRepo = seeder.createGitRepo('sample-jira-service');

    await dojo.open('dojo');
    await dojo.nav.goTo('changes');
    await dojo.changes.cloneAndOpen({ url: sampleRepo.fileUrl, name: 'sample-jira-service' });

    // 1. Jira is off by default: opening a change with `ticket: SHOP-12` shows nothing of Jira.
    await dojo.changes.workspace.openChange(/Add fictional health probe endpoint/i);
    await dojo.changes.workspace.expectJiraHiddenOnChange();

    // 2. Enable Jira in the settings dialog, configure the system's site + project + token, and save.
    await dojo.changes.workspace.configureJira({
      enabled: true,
      email: 'alex@example.com',
      system: 'sample-api',
      host: 'https://acme.atlassian.net',
      project: 'SHOP',
      token: 'sample-e2e-jira-token',
    });

    // Settings persist under <dataDir>/repos/jira-settings.json and NEVER contain the token.
    await expect.poll(() => host.repoExists('jira-settings.json')).toBe(true);
    const settingsText = readFileSync(host.pathInData('repos', 'jira-settings.json'), 'utf8');
    expect(JSON.parse(settingsText)).toEqual({ enabled: true, email: 'alex@example.com' });
    expect(settingsText).not.toContain('sample-e2e-jira-token');

    // 3. Re-open Jira settings and test the saved token (whoami).
    await dojo.changes.workspace.testJiraConnection('sample-api');

    // 4. The open change now shows its Jira ticket chip (`SHOP-12`, `To Do`) and allows manual ticket moves.
    await dojo.changes.workspace.expectTicketChip('SHOP-12', /To Do/i);
    await dojo.changes.workspace.moveTicketTo('In Progress');

    // 5. Starting a New change lets the engineer look up a Jira ticket (`SHOP-7`) and preview its Markdown.
    const preview = await dojo.changes.workspace.lookUpNewChangeTicket('sample-api', 'SHOP-7');
    await expect(preview).toContainText('Add graceful shutdown drain hook');
    await expect(preview).toContainText('SIGTERM');
  });
});
