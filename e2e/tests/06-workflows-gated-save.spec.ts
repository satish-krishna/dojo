import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Workflows, Statecharts, and gated persistence in workflows/shokunin.db', () => {
  test('routes Workflow Studio publish through the Gate and persists approved definitions in workflows/shokunin.db', async ({
    dojo,
    host,
    page,
  }) => {
    await dojo.open('dojo');
    expect(host.workflowsDbExists()).toBe(true);

    // Open Workflow Studio, start a new fictional workflow draft (avoiding reserved platform workflows), and publish.
    await dojo.nav.goTo('workflows');
    await dojo.workflows.expectLoaded();
    await dojo.workflows.createNewWorkflowDraft('Sample E2E Pipeline');
    await dojo.workflows.clickPublish();

    // Dojo's gated studio backend submits a Gate proposal rather than mutating directly.
    await dojo.nav.goTo('gate');
    await dojo.gate.filterBy('Waiting');
    await dojo.gate.openItemByTitle(/workflow|sample-e2e-pipeline/i);
    await dojo.gate.approve('Approved fictional E2E workflow.');

    // Reload Workflow Studio and confirm the approved workflow persisted in embedded SQLite.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await dojo.nav.goTo('workflows');
    await dojo.workflows.expectLoaded();
    await dojo.workflows.expectTextVisible(/sample-e2e-pipeline/i);

    // Also confirm sibling Shokunin modules mount cleanly with zero runtime errors.
    await dojo.nav.goTo('statecharts');
    await dojo.statecharts.expectLoaded();
    await dojo.nav.goTo('entities');
    await dojo.entities.expectLoaded();
    await dojo.nav.goTo('runs');
    await dojo.runs.expectLoaded();
  });
});
