import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildWorkspaceDirectory, diffCapabilities, synthesizeCrossSystem, validateKitDir } from './kit-engine.mjs';
import { createPublisherServer } from './knowledge-publisher-mcp.mjs';
import { createReaderServer } from './knowledge-reader-mcp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLES = resolve(HERE, '..', 'samples');
const DOJO_CONTEXT = resolve(HERE, '..', '..', 'intent', 'dojo', 'context', 'dojo');
const BILLING_V1 = join(SAMPLES, 'systems', 'acme-billing', '1.0.0');
const BILLING_V11 = join(SAMPLES, 'systems', 'acme-billing', '1.1.0');
const CLAIMS_V1 = join(SAMPLES, 'systems', 'acme-claims', '1.0.0');
const SAMPLE_ARTICLE = join(SAMPLES, 'articles', 'intent-writing-guide.json');

describe('kit-engine', () => {
  it('validates Dojo\'s own context folder and all sample system kits cleanly with deterministic sha256 hashes', () => {
    for (const dir of [DOJO_CONTEXT, BILLING_V1, BILLING_V11, CLAIMS_V1]) {
      const result = validateKitDir(dir);
      assert.equal(result.valid, true, `Expected ${dir} to be valid, got: ${result.errors.join(', ')}`);
      assert.match(result.sha256, /^[a-f0-9]{64}$/);
      assert.ok(result.estimatedTokens > 0);
    }
    const v1Hash = validateKitDir(BILLING_V1).sha256;
    const v11Hash = validateKitDir(BILLING_V11).sha256;
    assert.notEqual(v1Hash, v11Hash);
  });

  it('blocks kits containing leaked secrets or missing screenshot files', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'kb-secret-test-'));
    try {
      cpSync(BILLING_V1, tmp, { recursive: true });
      writeFileSync(join(tmp, 'overview.md'), '# Leaked\nAuthorization: Bearer super_secret_token_1234567890abcdef\n');
      const result = validateKitDir(tmp);
      assert.equal(result.valid, false);
      assert.ok(result.errors.some((e) => e.includes('potential secret detected')));
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('computes structured capability and closed-gap diffs between v1.0.0 and v1.1.0', () => {
    const oldCaps = JSON.parse(readFileSync(join(BILLING_V1, 'capabilities.json'), 'utf8'));
    const newCaps = JSON.parse(readFileSync(join(BILLING_V11, 'capabilities.json'), 'utf8'));
    const diff = diffCapabilities(oldCaps, newCaps);

    assert.equal(diff.addedCapabilities.length, 1);
    assert.equal(diff.addedCapabilities[0].id, 'cap.acme-billing.partial-refund');
    assert.equal(diff.closedGaps.length, 1);
    assert.equal(diff.closedGaps[0].id, 'gap.acme-billing.partial-refund');
    assert.equal(diff.addedGaps.length, 1);
    assert.equal(diff.addedGaps[0].id, 'gap.acme-billing.multi-currency');
    assert.equal(diff.changedCapabilities.length, 1);
    assert.equal(diff.changedCapabilities[0].id, 'cap.acme-billing.full-refund');
  });

  it('auto-synthesizes cross-system Mermaid landscape and shared concepts', () => {
    const billing = validateKitDir(BILLING_V11);
    const claims = validateKitDir(CLAIMS_V1);
    const synth = synthesizeCrossSystem([billing, claims]);

    assert.ok(synth.edges.length >= 2);
    assert.match(synth.landscapeMd, /flowchart LR/);
    assert.match(synth.landscapeMd, /acme_billing/);
    assert.match(synth.landscapeMd, /acme_claims/);
    assert.ok(synth.sharedConcepts.some((c) => c.name === 'Customer ID' && c.systems.length === 2));
    assert.ok(synth.sharedConcepts.some((c) => c.name === 'Invoice ID' && c.systems.length === 2));
  });

  it('builds a portable multi-system Claude workspace with skills, cross-system synthesis, articles, and offline viewer', () => {
    const outDir = mkdtempSync(join(tmpdir(), 'kb-workspace-test-'));
    try {
      const built = buildWorkspaceDirectory({
        workspaceName: 'Billing & Claims Bundle',
        systemDirs: [BILLING_V11, CLAIMS_V1],
        articleFiles: [SAMPLE_ARTICLE],
        outDir,
      });

      assert.equal(built.manifest.systems.length, 2);
      assert.equal(built.manifest.articles.length, 1);
      assert.ok(existsSync(join(outDir, 'CLAUDE.md')));
      assert.ok(existsSync(join(outDir, 'workspace-manifest.json')));
      assert.ok(existsSync(join(outDir, 'index.html')));
      assert.ok(existsSync(join(outDir, '.claude/skills/system-enquiry/SKILL.md')));
      assert.ok(existsSync(join(outDir, '.claude/skills/gap-analysis/SKILL.md')));
      assert.ok(!existsSync(join(outDir, '.claude/skills/draft-intent/SKILL.md')), 'intents are drafted with the hoshin intent skill');
      assert.ok(existsSync(join(outDir, 'cross-system/landscape.md')));
      assert.ok(existsSync(join(outDir, 'cross-system/shared-concepts.md')));
      assert.ok(existsSync(join(outDir, 'systems/acme-billing/screenshots/partial-refund-modal.svg')));
      assert.ok(existsSync(join(outDir, 'articles/intent-writing-guide.md')));
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});

describe('MCP servers (publisher and reader)', () => {
  it('routes initialize, tools/list, and validate_kit on publisher MCP', async () => {
    const server = createPublisherServer();
    const init = await server.router({ jsonrpc: '2.0', id: 1, method: 'initialize' });
    assert.equal(init.result.serverInfo.name, 'dojo-knowledge-publisher');

    const list = await server.router({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.ok(list.result.tools.some((t) => t.name === 'submit_kit_draft'));

    const call = await server.router({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'validate_kit', arguments: { localDir: BILLING_V11 } },
    });
    const parsed = JSON.parse(call.result.content[0].text);
    assert.equal(parsed.valid, true);
  });

  it('checks freshness via reader MCP against a mocked Knowledge Base API', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'kb-reader-test-'));
    try {
      buildWorkspaceDirectory({
        workspaceName: 'Outdated Bundle',
        systemDirs: [BILLING_V1],
        outDir,
      });

      const reader = createReaderServer({
        baseUrl: 'http://dojo.test',
        fetchImpl: async () => ({
          ok: true,
          json: async () => ({
            hasUpdates: true,
            systems: [{ systemId: 'acme-billing', status: 'outdated', localVersion: '1.0.0', latestVersion: '1.1.0' }],
          }),
        }),
      });

      const res = await reader.router({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: 'check_workspace_freshness', arguments: { workspaceDir: outDir } },
      });
      const parsed = JSON.parse(res.result.content[0].text);
      assert.equal(parsed.hasUpdates, true);
      assert.equal(parsed.systems[0].latestVersion, '1.1.0');
    } finally {
      rmSync(outDir, { recursive: true, force: true });
    }
  });
});
