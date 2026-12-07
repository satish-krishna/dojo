#!/usr/bin/env node
/**
 * Validates Dojo's own context folder (`intent/dojo/context/dojo/`, the one source of its Knowledge Base entry, read as it is)
 * and packages it into a portable Claude Desktop / Claude Code workspace ZIP archive with SHA-256 checksum
 * suitable for attaching to GitHub Releases (`dojo-knowledge-workspace.zip`).
 *
 * Usage:
 *   node knowledge/scripts/build-dojo-kit.mjs [--out knowledge/dist]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspaceDirectory, validateKitDir } from '../mcp/kit-engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_ROOT = resolve(HERE, '..');
const CATALOG_ROOT = join(KNOWLEDGE_ROOT, 'catalog');
const DOJO_KIT_DIR = resolve(KNOWLEDGE_ROOT, '..', 'intent', 'dojo', 'context', 'dojo');
const ARTICLES_DIR = join(CATALOG_ROOT, 'articles');

function parseOutDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) return resolve(process.cwd(), argv[i + 1]);
  }
  return join(KNOWLEDGE_ROOT, 'dist');
}

function createZip(sourceDir, zipPath) {
  rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      ['-NoProfile', '-Command', `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${zipPath}' -Force`],
      { stdio: 'inherit' },
    );
    return;
  }

  try {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: sourceDir, stdio: 'inherit' });
    return;
  } catch {
    // Fallback to Python stdlib zipfile when `zip` CLI is not installed.
  }

  execFileSync(
    'python3',
    [
      '-c',
      `import os, sys, zipfile
src, dst = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(dst, 'w', zipfile.ZIP_DEFLATED) as zf:
    for root, _, files in os.walk(src):
        for f in sorted(files):
            full = os.path.join(root, f)
            zf.write(full, os.path.relpath(full, src))`,
      sourceDir,
      zipPath,
    ],
    { stdio: 'inherit' },
  );
}

const outRoot = parseOutDir(process.argv.slice(2));
const validation = validateKitDir(DOJO_KIT_DIR);
if (!validation.valid) {
  console.error('Dojo context folder failed validation:');
  for (const err of validation.errors) console.error(`  - ${err}`);
  process.exit(1);
}

const articleFiles = existsSync(ARTICLES_DIR)
  ? readdirSync(ARTICLES_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort()
      .map((f) => join(ARTICLES_DIR, f))
  : [];

const workspaceDir = join(outRoot, 'dojo-knowledge-workspace');
rmSync(workspaceDir, { recursive: true, force: true });
mkdirSync(workspaceDir, { recursive: true });

const built = buildWorkspaceDirectory({
  workspaceName: 'Dojo Platform Knowledge Base',
  outDir: workspaceDir,
  systemDirs: [DOJO_KIT_DIR],
  articleFiles,
  portalUrl: 'https://github.com/satish-krishna/dojo',
});

const zipPath = join(outRoot, 'dojo-knowledge-workspace.zip');
createZip(workspaceDir, zipPath);

const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
writeFileSync(`${zipPath}.sha256`, `${sha256}  dojo-knowledge-workspace.zip\n`, 'utf8');

const pointerPath = join(outRoot, 'dojo-latest.json');
const pointerPayload = {
  schemaVersion: 1,
  systemId: validation.manifest.systemId,
  name: validation.manifest.name,
  version: validation.manifest.version,
  sha256,
  kitSha256: validation.sha256,
  assetFile: 'dojo-knowledge-workspace.zip',
  generatedAt: built.manifest.generatedAt,
  summary: validation.manifest.summary,
};
writeFileSync(pointerPath, `${JSON.stringify(pointerPayload, null, 2)}\n`, 'utf8');

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log(`Validated Dojo context: v${validation.manifest.version} (sha256=${validation.sha256}, ~${validation.estimatedTokens} tokens)`);
console.log(`Workspace folder:    ${built.outDir}`);
console.log(`Release archive:     ${zipPath} (${sizeKb} kB)`);
console.log(`Pointer metadata:    ${pointerPath}`);
console.log(`Archive SHA-256:     ${sha256}`);
