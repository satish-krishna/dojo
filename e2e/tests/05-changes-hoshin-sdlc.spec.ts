import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Changes (Hoshin SDLC) repository cloning and Kata 4.8.0 workspace', () => {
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

    // 4. Exercise Kata 4.8.0 pre-build change deletion directly from the workspace.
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
});
