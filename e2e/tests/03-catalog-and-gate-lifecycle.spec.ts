import { test, expect } from '../fixtures/dojo.fixture.ts';
import { buildFictionalAgentJson } from '../fixtures/seeder.ts';

test.describe('Agent Catalog and Gate full lifecycle', () => {
  test('proposes, admits, and retires an agent through the Gate and updates <dataDir>/catalog/<id>/agent.json', async ({
    dojo,
    host,
  }) => {
    const agentId = 'e2e-triage-agent';
    const agentName = 'E2E Triage Agent (sample)';
    const entryJson = buildFictionalAgentJson({ id: agentId, name: agentName, version: '1.0.0' });

    await dojo.open('dojo');
    await dojo.nav.goTo('catalog');

    // 1. Propose a new agent in Catalog -> sends proposal to Gate.
    await dojo.catalog.proposeNewAgent({
      entryJson,
      note: 'Admit fictional triage agent for E2E verification.',
      evidence: 'eval | Fictional eval suite | https://example.com/evals/1',
    });

    // 2. Follow the fluent link into Gate, verify decline requires a comment, then approve.
    const gate = await dojo.catalog.openInGate();
    await gate.expectPreviewContains(`Admit agent '${agentName}'`);
    await gate.expectDeclineWithoutCommentBlocked();
    await gate.approve('Approved fictional E2E agent.');
    await gate.expectAuditEntryContaining('Approved fictional E2E agent.');

    // 3. Verify disk persistence at <dataDir>/catalog/<id>/agent.json.
    await expect.poll(() => host.catalogFileExists(agentId, 'agent.json')).toBe(true);

    // 4. Return to Catalog, verify Admitted status, then propose retirement.
    await dojo.nav.goTo('catalog');
    await dojo.catalog.expectAgentRowStatus(agentId, /Admitted/i);
    await dojo.catalog.openAgent(agentId);
    await dojo.catalog.proposeRetire('Retiring fictional agent at end of E2E flow.');

    // 5. Approve retirement in Gate and confirm whole agent folder moved to catalog/retired/<id>/agent.json.
    const retireGate = await dojo.catalog.openInGate();
    await retireGate.approve('Confirmed retirement.');

    await expect.poll(() => host.catalogFileExists('retired', agentId, 'agent.json')).toBe(true);
    expect(host.catalogFileExists(agentId, 'agent.json')).toBe(false);
  });

  test('checks and pulls new agents from a local upstream folder into <dataDir>/catalog/', async ({
    dojo,
    host,
    seeder,
  }) => {
    const upstreamDir = seeder.createCatalogUpstreamFolder('sample-upstream', [
      { id: 'upstream-helper', name: 'Upstream Helper (sample)', version: '2.1.0' },
    ]);

    await dojo.open('dojo');
    await dojo.nav.goTo('catalog');

    await dojo.catalog.upstream.configureFolderUpstream(upstreamDir);
    await dojo.catalog.upstream.check();
    await dojo.catalog.upstream.expectDifferenceRow('upstream-helper', 'Ready to pull');
    await dojo.catalog.upstream.pull();

    await expect.poll(() => host.catalogFileExists('upstream-helper', 'agent.json')).toBe(true);
    await dojo.catalog.expectAgentRowStatus('upstream-helper', /Admitted/i);
  });
});
