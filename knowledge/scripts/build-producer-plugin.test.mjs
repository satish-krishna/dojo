import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildProducerPlugin } from './build-producer-plugin.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_ROOT = resolve(HERE, '..');
const SAMPLE_KIT_DIR = join(KNOWLEDGE_ROOT, 'samples', 'systems', 'acme-billing', '1.1.0');
const SAMPLE_CONTEXT_DIR = join(KNOWLEDGE_ROOT, 'samples', 'intent', 'acme', 'context', 'acme-cart');

describe('build-producer-plugin', () => {
  it('bundles a valid Claude Code plugin, installs into a target repo, and packages a system kit and a context folder', () => {
    const tmpRoot = mkdtempSync(join(tmpdir(), 'dojo-kb-plugin-test-'));
    try {
      const distDir = join(tmpRoot, 'dist');
      const result = buildProducerPlugin({ outDir: distDir, version: '1.2.3' });

      // 1. Verify plugin structure, manifest, MCP config, skills, and checksum
      const pluginJson = JSON.parse(readFileSync(join(result.pluginDir, '.claude-plugin', 'plugin.json'), 'utf8'));
      assert.equal(pluginJson.name, 'dojo-knowledge-producer');
      assert.equal(pluginJson.version, '1.2.3');
      assert.equal(pluginJson.skills, undefined, 'the docs are written by the hoshin context skill');
      assert.ok(!existsSync(join(result.pluginDir, 'skills')));

      const mcpJson = JSON.parse(readFileSync(join(result.pluginDir, '.mcp.json'), 'utf8'));
      assert.ok(mcpJson.mcpServers['dojo-knowledge-publisher']);

      for (const rel of [
        'consumer-skills/system-enquiry/SKILL.md',
        'schemas/system-manifest.schema.json',
        'schemas/capabilities.schema.json',
        'templates/CLAUDE.md',
        'mcp/kit-engine.mjs',
        'mcp/context-folder.mjs',
        'mcp/knowledge-publisher-mcp.mjs',
        'scripts/package-kit.mjs',
        'install.mjs',
        'README.md',
      ]) {
        assert.ok(existsSync(join(result.pluginDir, rel)), `Expected plugin file ${rel}`);
      }

      assert.ok(existsSync(result.zipPath));
      assert.ok(existsSync(`${result.zipPath}.sha256`));
      assert.match(result.sha256, /^[0-9a-f]{64}$/);

      // 2. Verify standalone project installer copies skills + runtime and writes .mcp.json
      const fakeRepo = join(tmpRoot, 'sample-app-repo');
      execFileSync(
        process.execPath,
        [join(result.pluginDir, 'install.mjs'), '--target', fakeRepo, '--dojo-url', 'https://dojo.internal.example'],
        { stdio: 'pipe' },
      );

      assert.ok(!existsSync(join(fakeRepo, '.claude', 'skills')));
      assert.ok(existsSync(join(fakeRepo, '.dojo-knowledge-plugin', 'mcp', 'knowledge-publisher-mcp.mjs')));
      const repoMcp = JSON.parse(readFileSync(join(fakeRepo, '.mcp.json'), 'utf8'));
      assert.equal(
        repoMcp.mcpServers['dojo-knowledge-publisher'].env.DOJO_BASE_URL,
        'https://dojo.internal.example',
      );

      // 3. Verify standalone package-kit.mjs validates and emits ZIP + .sha256 + <systemId>-latest.json
      const pkgOut = join(tmpRoot, 'kit-release');
      execFileSync(
        process.execPath,
        [join(fakeRepo, '.dojo-knowledge-plugin', 'scripts', 'package-kit.mjs'), SAMPLE_KIT_DIR, '--out', pkgOut],
        { stdio: 'pipe' },
      );

      assert.ok(existsSync(join(pkgOut, 'acme-billing-knowledge-workspace.zip')));
      assert.ok(existsSync(join(pkgOut, 'acme-billing-knowledge-workspace.zip.sha256')));
      const pointer = JSON.parse(readFileSync(join(pkgOut, 'acme-billing-latest.json'), 'utf8'));
      assert.equal(pointer.systemId, 'acme-billing');
      assert.equal(pointer.version, '1.1.0');
      assert.equal(pointer.assetFile, 'acme-billing-knowledge-workspace.zip');
      assert.match(pointer.sha256, /^[0-9a-f]{64}$/);

      // 4. A repository's context folder is packaged as it is.
      const ctxOut = join(tmpRoot, 'context-release');
      execFileSync(
        process.execPath,
        [join(fakeRepo, '.dojo-knowledge-plugin', 'scripts', 'package-kit.mjs'), SAMPLE_CONTEXT_DIR, '--out', ctxOut],
        { stdio: 'pipe' },
      );
      const ctxPointer = JSON.parse(readFileSync(join(ctxOut, 'acme-cart-latest.json'), 'utf8'));
      assert.equal(ctxPointer.version, '2026.12.6');
      assert.ok(existsSync(join(ctxOut, 'acme-cart-knowledge-workspace', 'systems', 'acme-cart', 'rules.md')));
      assert.ok(!existsSync(join(ctxOut, 'acme-cart-knowledge-workspace', 'systems', 'acme-cart', 'manifest.json')));
    } finally {
      rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
