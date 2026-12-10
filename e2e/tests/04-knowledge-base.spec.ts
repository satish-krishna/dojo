import { test, expect } from '../fixtures/dojo.fixture.ts';

test.describe('Knowledge Base context docs, Mermaid rendering, and local context/ clones', () => {
  test('renders sample context Markdown with live Mermaid SVG, toggles Focus mode, and searches across systems', async ({
    dojo,
  }) => {
    await dojo.open('dojo');
    await dojo.nav.goTo('knowledge');

    await dojo.knowledge.selectDoc('Workflows');
    await dojo.knowledge.expectMermaidSvgVisible();

    await dojo.knowledge.toggleFocusMode();
    await dojo.knowledge.expectFocusMode(true);
    await dojo.knowledge.toggleFocusMode();
    await dojo.knowledge.expectFocusMode(false);

    await dojo.knowledge.searchCrossSystem('invoice');
    await expect(dojo.knowledge.root).toContainText(/billing|invoice/i);
  });

  test('registers a Git repository KB source and clones it directly into <dataDir>/context/<source-id>/', async ({
    dojo,
    host,
    seeder,
  }) => {
    const systemId = 'fictional-payments';
    const kbRepo = seeder.createKnowledgeGitRepo(systemId, 'payments-service');

    await dojo.open('dojo');
    await dojo.nav.goTo('knowledge');

    await dojo.knowledge.addRepositorySource({
      systemId,
      name: 'Fictional Payments (sample)',
      owner: 'Sample Payments Team',
      domain: 'Finance',
      repoUrl: kbRepo.fileUrl,
      branch: 'main',
    });

    await dojo.knowledge.expectSystemListed('Fictional Payments');
    await expect.poll(() => host.contextExists('kb-registry.json')).toBe(true);
    await dojo.knowledge.pullLatestForSelectedSystem();
    await expect.poll(() => host.contextExists(systemId, '.git')).toBe(true);

    // Switch back to Docs & Diagrams for the newly cloned system and verify its Mermaid diagram renders.
    await dojo.knowledge.switchTab('docs');
    await dojo.knowledge.selectSystem(systemId);
    await expect(dojo.knowledge.root).toContainText('Clearly marked fictional Knowledge Base repository');
    await dojo.knowledge.expectMermaidSvgVisible();
  });
});
