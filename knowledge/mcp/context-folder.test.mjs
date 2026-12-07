import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { contextVersion, isContextFolder, parseSimpleYaml, readContextFolder, sectionTable, splitFrontMatter } from './context-folder.mjs';
import { buildWorkspaceDirectory, diffCapabilities, loadCapabilities, validateKitDir } from './kit-engine.mjs';
import { createPublisherServer } from './knowledge-publisher-mcp.mjs';
import { createReaderServer } from './knowledge-reader-mcp.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const CART = resolve(HERE, '..', 'samples', 'intent', 'acme', 'context', 'acme-cart');
const BILLING_V11 = resolve(HERE, '..', 'samples', 'systems', 'acme-billing', '1.1.0');

function copyCart() {
  const dir = join(mkdtempSync(join(tmpdir(), 'kb-context-')), 'acme-cart');
  cpSync(CART, dir, { recursive: true });
  return dir;
}

describe('context-folder', () => {
  it('reads a repository context folder as it is into the manifest and capabilities records', () => {
    assert.equal(isContextFolder(CART), true);
    assert.equal(isContextFolder(BILLING_V11), false);
    const { manifest, capabilities, markdownFiles, errors } = readContextFolder(CART);
    assert.deepEqual(errors, []);
    assert.equal(manifest.systemId, 'acme-cart');
    assert.equal(manifest.name, 'Sample Cart (Fictional)');
    assert.equal(manifest.version, '2026.12.6');
    assert.equal(manifest.owner, 'Sample Commerce Team');
    assert.deepEqual(manifest.tags, ['sample', 'cart']);
    assert.match(manifest.summary, /^Fictional sample: the cart/);
    assert.equal(manifest.sourceCommit, '0123456789abcdef0123456789abcdef01234567');
    assert.equal(manifest.generatedAt, '2026-12-06T00:00:00Z');
    assert.deepEqual(manifest.screenshots, [
      { id: 'cart-overview', file: 'screenshots/cart-overview.svg', title: 'cart overview', caption: 'A customer adds a product to their cart.', capabilityIds: ['cap.acme-cart.add-to-cart'] },
    ]);
    const [add, checkout] = capabilities.capabilities;
    assert.equal(add.id, 'cap.acme-cart.add-to-cart');
    assert.deepEqual(add.rules, ['C1: A cart holds at most 7 items.']);
    assert.deepEqual(add.screenshotIds, ['cart-overview']);
    assert.equal(checkout.status, 'beta');
    assert.deepEqual(checkout.relatedSystems, ['acme-billing']);
    assert.deepEqual(capabilities.knownGaps, [{ id: 'gap.acme-cart.multi-currency', name: 'A cart is priced in US dollars only.', summary: 'A cart is priced in US dollars only.', workaround: null, relatedSystems: [] }]);
    assert.deepEqual(capabilities.integrations[0].sharedIdentifiers, ['Customer ID', 'Invoice ID']);
    assert.equal(capabilities.concepts[1].identifier, 'Customer ID');
    assert.ok(!markdownFiles['overview.md'].includes('source_commit'));
    assert.ok(markdownFiles['rules.md'].includes('C2'));
  });

  it('reads the front matter subset, tables, and versions', () => {
    assert.deepEqual(parseSimpleYaml('a: 1\n# note\nlist: [x, "y"]\nmap:\n  k: v\n  q: \'w\'\nb: c'), { a: '1', list: ['x', 'y'], map: { k: 'v', q: 'w' }, b: 'c' });
    assert.deepEqual(splitFrontMatter('no front matter'), { data: {}, body: 'no front matter' });
    assert.deepEqual(sectionTable('## T\n\nNone.\n', 'T'), []);
    assert.deepEqual(sectionTable('## T\n\n```\n| a |\n|---|\n| x |\n```\n\n| a \\| b | c |\n|---|---|\n| 1 | 2 |\n## U\n| z |\n|---|\n| 9 |\n', 'T'), [{ 'a | b': '1', c: '2' }]);
    assert.equal(contextVersion({ version: '2.0.0', date: '2026-01-02' }), '2.0.0');
    assert.equal(contextVersion({ date: '2026-01-02' }), '2026.1.2');
    assert.equal(contextVersion({}), '0.0.0');
  });

  it('validates a context folder: missing files and fields, bad IDs and statuses, secrets', () => {
    assert.equal(validateKitDir(CART).valid, true);
    const dir = copyCart();
    try {
      rmSync(join(dir, 'rules.md'));
      const overview = readFileSync(join(dir, 'overview.md'), 'utf8');
      writeFileSync(join(dir, 'overview.md'), overview.replace('date: 2026-12-06\n', ''));
      const caps = readFileSync(join(dir, 'capabilities.md'), 'utf8');
      writeFileSync(join(dir, 'capabilities.md'), caps.replace('| cap.check-out |', '| cap.Check Out |').replace('| beta |', '| live |'));
      writeFileSync(join(dir, 'workflows.md'), '# Workflows\n\nAuthorization: Bearer super_secret_token_1234567890abcdef\n');
      const result = validateKitDir(dir);
      assert.equal(result.valid, false);
      assert.ok(result.errors.includes('Missing required context file: rules.md'), result.errors.join('\n'));
      assert.ok(result.errors.includes('overview.md: front matter lacks date'));
      assert.ok(result.errors.some((e) => e.startsWith("capabilities.md: invalid capability id 'cap.acme-cart.Check Out'")));
      assert.ok(result.errors.some((e) => e.startsWith("capabilities.md: invalid status 'live'")));
      assert.ok(result.errors.some((e) => e.includes('workflows.md: potential secret detected')));
    } finally {
      rmSync(dirname(dir), { recursive: true, force: true });
    }
  });

  it('diffs two context folders, builds a workspace with a kit beside it, and lists its screenshots', async () => {
    const dir = copyCart();
    const out = mkdtempSync(join(tmpdir(), 'kb-context-ws-'));
    try {
      const caps = readFileSync(join(dir, 'capabilities.md'), 'utf8');
      writeFileSync(join(dir, 'capabilities.md'), caps.replace(/\| cap\.check-out .*\n/, '| cap.save-for-later | A customer saves a product for later. | supported | Customer | — | — | — |\n'));
      const diff = diffCapabilities(loadCapabilities(CART), loadCapabilities(dir));
      assert.deepEqual(diff.addedCapabilities.map((c) => c.id), ['cap.acme-cart.save-for-later']);
      assert.deepEqual(diff.removedCapabilities.map((c) => c.id), ['cap.acme-cart.check-out']);

      const built = buildWorkspaceDirectory({ workspaceName: 'Cart and Billing', outDir: out, systemDirs: [CART, BILLING_V11] });
      assert.deepEqual(built.manifest.systems.map((s) => s.systemId), ['acme-cart', 'acme-billing']);
      assert.ok(existsSync(join(out, 'systems', 'acme-cart', 'rules.md')), 'the context folder is copied as it is');
      assert.ok(!existsSync(join(out, 'systems', 'acme-cart', 'manifest.json')), 'nothing is generated beside it');
      assert.match(readFileSync(join(out, 'cross-system', 'landscape.md'), 'utf8'), /acme_cart -->/);

      const reader = createReaderServer({ baseUrl: 'http://dojo.test', fetchImpl: async () => ({ ok: true, json: async () => ({}) }) });
      const res = await reader.router({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_screenshots', arguments: { workspaceDir: out, systemId: 'acme-cart' } } });
      const parsed = JSON.parse(res.result.content[0].text);
      assert.equal(parsed.version, '2026.12.6');
      assert.equal(parsed.screenshots[0].id, 'cart-overview');

      const publisher = createPublisherServer();
      const call = await publisher.router({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'diff_kits', arguments: { oldDir: CART, newDir: dir } } });
      assert.equal(JSON.parse(call.result.content[0].text).addedCapabilities.length, 1);
    } finally {
      rmSync(dirname(dir), { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  });
});
