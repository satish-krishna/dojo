#!/usr/bin/env node
/**
 * Bundles the self-contained Knowledge Base Producer Plugin that engineers can install into
 * Claude Code (via `--plugin-dir` or the included `install.mjs`) to extract, sanitize, diff,
 * validate, and package application Knowledge Base kits from any repository.
 *
 * Outputs (under `--out`, default `knowledge/dist`):
 *   - dojo-knowledge-producer-plugin/          (ready-to-use Claude Code plugin directory)
 *   - dojo-knowledge-producer-plugin.zip       (portable cross-platform archive)
 *   - dojo-knowledge-producer-plugin.zip.sha256
 *
 * Usage:
 *   node knowledge/scripts/build-producer-plugin.mjs [--out knowledge/dist] [--version 1.0.0]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(KNOWLEDGE_ROOT, '..');

function parseArgs(argv) {
  let outDir = join(KNOWLEDGE_ROOT, 'dist');
  let version = readDefaultVersion();
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out' && argv[i + 1]) outDir = resolve(process.cwd(), argv[++i]);
    else if (argv[i] === '--version' && argv[i + 1]) version = argv[++i];
  }
  return { outDir, version };
}

function readDefaultVersion() {
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    if (typeof pkg?.version === 'string' && pkg.version.trim()) return pkg.version.trim();
  } catch {
    // Fall back to 1.0.0.
  }
  return '1.0.0';
}

function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function createZip(sourceDir, zipPath) {
  rmSync(zipPath, { force: true });
  if (process.platform === 'win32') {
    execFileSync(
      'powershell',
      ['-NoProfile', '-Command', `Compress-Archive -Path ${psQuote(join(sourceDir, '*'))} -DestinationPath ${psQuote(zipPath)} -Force`],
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

function packageKitScriptSource() {
  return `#!/usr/bin/env node
/**
 * Validates an extracted system Knowledge Base directory (for example \`.knowledge-out/<systemId>\`)
 * and builds a release-ready workspace ZIP, SHA-256 checksum, and \`<systemId>-latest.json\` pointer
 * suitable for GitHub Releases, Confluence attachments, shared/OneDrive folders, or HTTP indexes.
 *
 * Usage:
 *   node scripts/package-kit.mjs <kit-dir> [--out ./kb-dist] [--portal-url <url>]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorkspaceDirectory, validateKitDir } from '../mcp/kit-engine.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const kitArg = argv[0];
if (!kitArg || kitArg.startsWith('-')) {
  console.error('Usage: node scripts/package-kit.mjs <kit-dir> [--out ./kb-dist] [--portal-url <url>]');
  process.exit(2);
}

let outDir = resolve(process.cwd(), 'kb-dist');
let portalUrl = '';
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === '--out' && argv[i + 1]) outDir = resolve(process.cwd(), argv[++i]);
  else if (argv[i] === '--portal-url' && argv[i + 1]) portalUrl = argv[++i];
}

const kitDir = resolve(process.cwd(), kitArg);
const validation = validateKitDir(kitDir);
if (!validation.valid) {
  console.error('Knowledge Base kit failed validation:');
  for (const err of validation.errors) console.error('  - ' + err);
  process.exit(1);
}
for (const warn of validation.warnings) console.warn('WARN: ' + warn);

const { systemId, name, version, summary } = validation.manifest;
const workspaceDir = join(outDir, systemId + '-knowledge-workspace');
rmSync(workspaceDir, { recursive: true, force: true });
mkdirSync(workspaceDir, { recursive: true });

const built = buildWorkspaceDirectory({
  workspaceName: name + ' Knowledge Base',
  outDir: workspaceDir,
  systemDirs: [kitDir],
  portalUrl,
});

const assetFile = systemId + '-knowledge-workspace.zip';
const zipPath = join(outDir, assetFile);
rmSync(zipPath, { force: true });

if (process.platform === 'win32') {
  const psQuote = (v) => "'" + String(v).replace(/'/g, "''") + "'";
  execFileSync(
    'powershell',
    ['-NoProfile', '-Command', 'Compress-Archive -Path ' + psQuote(join(workspaceDir, '*')) + ' -DestinationPath ' + psQuote(zipPath) + ' -Force'],
    { stdio: 'inherit' },
  );
} else {
  try {
    execFileSync('zip', ['-r', '-q', zipPath, '.'], { cwd: workspaceDir, stdio: 'inherit' });
  } catch {
    execFileSync(
      'python3',
      [
        '-c',
        'import os, sys, zipfile\\nsrc, dst = sys.argv[1], sys.argv[2]\\nwith zipfile.ZipFile(dst, "w", zipfile.ZIP_DEFLATED) as zf:\\n for r, _, fs in os.walk(src):\\n  for f in sorted(fs):\\n   p = os.path.join(r, f)\\n   zf.write(p, os.path.relpath(p, src))',
        workspaceDir,
        zipPath,
      ],
      { stdio: 'inherit' },
    );
  }
}

const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
writeFileSync(zipPath + '.sha256', sha256 + '  ' + assetFile + '\\n', 'utf8');

const pointerFile = systemId + '-latest.json';
const pointerPath = join(outDir, pointerFile);
const pointerPayload = {
  schemaVersion: 1,
  systemId,
  name,
  version,
  sha256,
  kitSha256: validation.sha256,
  assetFile,
  generatedAt: built.manifest.generatedAt,
  summary,
};
writeFileSync(pointerPath, JSON.stringify(pointerPayload, null, 2) + '\\n', 'utf8');

const sizeKb = (statSync(zipPath).size / 1024).toFixed(1);
console.log('Validated kit:   ' + systemId + ' v' + version + ' (~' + validation.estimatedTokens + ' tokens)');
console.log('Release ZIP:     ' + zipPath + ' (' + sizeKb + ' kB)');
console.log('Pointer JSON:    ' + pointerPath);
console.log('Archive SHA-256: ' + sha256);
`;
}

function installerScriptSource() {
  return `#!/usr/bin/env node
/**
 * Installs the Knowledge Base Producer Plugin skills and Publisher MCP server into either:
 *   - A specific repository (\`--target /path/to/repo\` -> \`.claude/skills/\`, \`.mcp.json\`, \`.dojo-kb-plugin/\`)
 *   - Your global Claude Code profile (\`--global\` -> \`~/.claude/skills/\` and \`~/.dojo-kb-plugin/\`)
 *
 * You can also load this folder directly with zero installation using:
 *   claude --plugin-dir /path/to/dojo-knowledge-producer-plugin
 *
 * Usage:
 *   node install.mjs --target /path/to/your-repo [--dojo-url http://localhost:5000]
 *   node install.mjs --global [--dojo-url http://localhost:5000]
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_ROOT = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);

let targetRepo = null;
let installGlobal = false;
let dojoUrl = process.env.DOJO_BASE_URL || 'http://localhost:5000';

for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--target' && argv[i + 1]) targetRepo = resolve(process.cwd(), argv[++i]);
  else if (argv[i] === '--global') installGlobal = true;
  else if (argv[i] === '--dojo-url' && argv[i + 1]) dojoUrl = argv[++i];
}

if (!targetRepo && !installGlobal) {
  console.error('Specify --target <repo-dir> (project install) or --global (user ~/.claude install).');
  console.error('Or load directly with zero install: claude --plugin-dir ' + PLUGIN_ROOT);
  process.exit(2);
}

function copyRuntimeFiles(destRoot) {
  mkdirSync(destRoot, { recursive: true });
  for (const dir of ['mcp', 'schemas', 'templates', 'consumer-skills', 'scripts']) {
    const src = join(PLUGIN_ROOT, dir);
    if (existsSync(src)) {
      cpSync(src, join(destRoot, dir), { recursive: true, force: true });
    }
  }
}

function mergeMcpJson(mcpPath, serverCommandArgs, baseUrl) {
  let current = { mcpServers: {} };
  if (existsSync(mcpPath)) {
    try {
      const parsed = JSON.parse(readFileSync(mcpPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        current = { ...parsed, mcpServers: { ...(parsed.mcpServers || {}) } };
      }
    } catch {
      // Overwrite invalid JSON cleanly.
    }
  }
  current.mcpServers['dojo-knowledge-publisher'] = {
    command: 'node',
    args: serverCommandArgs,
    env: { DOJO_BASE_URL: baseUrl },
  };
  writeFileSync(mcpPath, JSON.stringify(current, null, 2) + '\\n', 'utf8');
}

if (installGlobal) {
  const home = homedir();
  const skillsDest = join(home, '.claude', 'skills');
  const runtimeDest = join(home, '.dojo-knowledge-plugin');
  mkdirSync(skillsDest, { recursive: true });
  cpSync(join(PLUGIN_ROOT, 'skills'), skillsDest, { recursive: true, force: true });
  copyRuntimeFiles(runtimeDest);

  const publisherPath = join(runtimeDest, 'mcp', 'knowledge-publisher-mcp.mjs');
  console.log('Installed producer skills into: ' + skillsDest);
  console.log('Installed MCP & CLI runtime into: ' + runtimeDest);
  console.log('');
  console.log('Add this MCP server to Claude Code (claude mcp add) or Claude Desktop config:');
  console.log(
    JSON.stringify(
      {
        mcpServers: {
          'dojo-knowledge-publisher': {
            command: 'node',
            args: [publisherPath],
            env: { DOJO_BASE_URL: dojoUrl },
          },
        },
      },
      null,
      2,
    ),
  );
} else {
  const skillsDest = join(targetRepo, '.claude', 'skills');
  const runtimeDest = join(targetRepo, '.dojo-knowledge-plugin');
  mkdirSync(skillsDest, { recursive: true });
  cpSync(join(PLUGIN_ROOT, 'skills'), skillsDest, { recursive: true, force: true });
  copyRuntimeFiles(runtimeDest);

  const mcpPath = join(targetRepo, '.mcp.json');
  mergeMcpJson(mcpPath, ['./.dojo-knowledge-plugin/mcp/knowledge-publisher-mcp.mjs'], dojoUrl);

  console.log('Installed Knowledge Base producer skills into: ' + skillsDest);
  console.log('Installed MCP & CLI runtime into:              ' + runtimeDest);
  console.log('Updated MCP configuration:                     ' + mcpPath);
  console.log('');
  console.log('Next steps inside ' + targetRepo + ':');
  console.log('  1. Open Claude Code and invoke /knowledge-extract to build .knowledge-out/<systemId>/');
  console.log('  2. Run /knowledge-sanitize to verify zero secrets, PII, or raw source leaks');
  console.log('  3. Package for release: node .dojo-knowledge-plugin/scripts/package-kit.mjs .knowledge-out/<systemId>');
}
`;
}

function pluginReadmeSource(version) {
  return `# Knowledge Base Producer Plugin (v${version})

Self-contained, zero-dependency plugin bundle for engineers to extract, sanitize, diff, validate, and package plain-language **Knowledge Base** context kits (including Mermaid diagrams and UI screenshots) from any application repository.

## Prerequisites

- Node.js 22+ (zero external npm packages required)
- Claude Code (or any agent runtime that supports \`SKILL.md\` and stdio MCP servers)

## Option 1 — Load directly as a Claude Code plugin (zero install)

\`\`\`bash
claude --plugin-dir /path/to/dojo-knowledge-producer-plugin
\`\`\`

This automatically registers:

- Producer skills: \`knowledge-extract\`, \`knowledge-diff\`, and \`knowledge-sanitize\`
- Publisher MCP server: \`dojo-knowledge-publisher\` (\`list_systems\`, \`get_published_kit\`, \`validate_kit\`, \`diff_kits\`, \`build_workspace\`, \`submit_kit_draft\`)

## Option 2 — Install into a repository or your user profile

\`\`\`bash
# Project install (copies .claude/skills/knowledge-*, .dojo-knowledge-plugin/, and merges .mcp.json)
node install.mjs --target /path/to/your-app-repo --dojo-url http://localhost:5000

# Global user install (copies skills into ~/.claude/skills/ and tools into ~/.dojo-knowledge-plugin/)
node install.mjs --global --dojo-url http://localhost:5000
\`\`\`

## Engineer workflow

1. **Extract:** Open Claude Code in your application repository and run \`knowledge-extract\` to produce \`.knowledge-out/<systemId>/\` (\`manifest.json\`, \`capabilities.json\`, 7 Markdown docs with Mermaid diagrams, and optional redacted screenshots).
2. **Diff (on updates):** Run \`knowledge-diff\` against the previously published version to generate plain-English release notes and choose the semantic version bump.
3. **Sanitize & validate:** Run \`knowledge-sanitize\` and validate deterministically:
   \`\`\`bash
   node mcp/kit-engine.mjs validate .knowledge-out/<systemId>
   \`\`\`
4. **Package for distribution (GitHub Release, Confluence attachment, shared folder, or HTTP index):**
   \`\`\`bash
   node scripts/package-kit.mjs .knowledge-out/<systemId> --out ./kb-dist
   \`\`\`
   This emits \`<systemId>-knowledge-workspace.zip\`, \`.sha256\`, and \`<systemId>-latest.json\` ready to publish or submit through Dojo's Gate via \`submit_kit_draft\`.
`;
}

export function buildProducerPlugin({ outDir, version }) {
  const pluginFolderName = 'dojo-knowledge-producer-plugin';
  const pluginDir = join(outDir, pluginFolderName);
  rmSync(pluginDir, { recursive: true, force: true });
  mkdirSync(join(pluginDir, '.claude-plugin'), { recursive: true });
  mkdirSync(join(pluginDir, 'mcp'), { recursive: true });
  mkdirSync(join(pluginDir, 'scripts'), { recursive: true });

  // 1. Standard Claude Code plugin manifest + MCP wiring
  const pluginManifest = {
    name: 'dojo-knowledge-producer',
    version,
    description:
      'Engineer-side Knowledge Base skills (knowledge-extract, knowledge-diff, knowledge-sanitize), schemas, validator/packager CLI, and Publisher MCP server.',
    skills: './skills/',
    mcpServers: './.mcp.json',
  };
  writeFileSync(
    join(pluginDir, '.claude-plugin', 'plugin.json'),
    `${JSON.stringify(pluginManifest, null, 2)}\n`,
    'utf8',
  );

  const mcpConfig = {
    mcpServers: {
      'dojo-knowledge-publisher': {
        command: 'node',
        args: ['${CLAUDE_PLUGIN_ROOT}/mcp/knowledge-publisher-mcp.mjs'],
        env: {
          DOJO_BASE_URL: '${DOJO_BASE_URL:-http://localhost:5000}',
        },
      },
    },
  };
  writeFileSync(join(pluginDir, '.mcp.json'), `${JSON.stringify(mcpConfig, null, 2)}\n`, 'utf8');

  // 2. Producer skills (discovered by Claude Code), consumer skills (bundled into built workspaces), schemas, templates
  cpSync(join(KNOWLEDGE_ROOT, 'skills', 'producer'), join(pluginDir, 'skills'), { recursive: true });
  cpSync(join(KNOWLEDGE_ROOT, 'skills', 'consumer'), join(pluginDir, 'consumer-skills'), { recursive: true });
  cpSync(join(KNOWLEDGE_ROOT, 'schemas'), join(pluginDir, 'schemas'), { recursive: true });
  cpSync(join(KNOWLEDGE_ROOT, 'templates'), join(pluginDir, 'templates'), { recursive: true });

  // 3. Zero-dependency MCP server and deterministic kit engine
  for (const file of ['kit-engine.mjs', 'knowledge-publisher-mcp.mjs', 'mcp-stdio.mjs']) {
    const dest = join(pluginDir, 'mcp', file);
    copyFileSync(join(KNOWLEDGE_ROOT, 'mcp', file), dest);
    if (process.platform !== 'win32') chmodSync(dest, 0o755);
  }

  // 4. Standalone packager CLI, cross-platform installer, and engineer quickstart README
  const packageKitPath = join(pluginDir, 'scripts', 'package-kit.mjs');
  writeFileSync(packageKitPath, packageKitScriptSource(), 'utf8');
  const installPath = join(pluginDir, 'install.mjs');
  writeFileSync(installPath, installerScriptSource(), 'utf8');
  writeFileSync(join(pluginDir, 'README.md'), pluginReadmeSource(version), 'utf8');
  if (process.platform !== 'win32') {
    chmodSync(packageKitPath, 0o755);
    chmodSync(installPath, 0o755);
  }

  // 5. Zip archive + SHA-256 checksum
  const zipName = `${pluginFolderName}.zip`;
  const zipPath = join(outDir, zipName);
  createZip(pluginDir, zipPath);
  const sha256 = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
  writeFileSync(`${zipPath}.sha256`, `${sha256}  ${zipName}\n`, 'utf8');

  return { pluginDir, zipPath, sha256, sizeBytes: statSync(zipPath).size };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const result = buildProducerPlugin(opts);
  const sizeKb = (result.sizeBytes / 1024).toFixed(1);
  console.log(`Plugin folder:   ${result.pluginDir}`);
  console.log(`Plugin archive:  ${result.zipPath} (${sizeKb} kB)`);
  console.log(`Archive SHA-256: ${result.sha256}`);
}
