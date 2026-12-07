#!/usr/bin/env node
/**
 * Deterministic Knowledge Base kit validator (for kit folders and for repositories' context folders, read as they
 * are through context-folder.mjs), hasher, differ, cross-system auto-synthesizer,
 * and portable Claude workspace builder. Uses only Node.js built-in modules so it runs anywhere.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isContextFolder, readContextFolder } from './context-folder.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const KNOWLEDGE_ROOT = resolve(HERE, '..');

export const REQUIRED_KIT_FILES = [
  'manifest.json',
  'capabilities.json',
  'overview.md',
  'capabilities.md',
  'workflows.md',
  'data-and-concepts.md',
  'integrations.md',
  'constraints-and-gaps.md',
  'changelog.md',
];

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SEMVER_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/;
const CAP_ID_RE = /^cap\.[a-z0-9-]+\.[a-z0-9.-]+$/;
const GAP_ID_RE = /^gap\.[a-z0-9-]+\.[a-z0-9.-]+$/;
const MAX_RECOMMENDED_TOKENS = 25000;

const SECRET_PATTERNS = [
  { name: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'AWS access key', re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}\b/ },
  { name: 'Bearer credential', re: /Authorization:\s*Bearer\s+[A-Za-z0-9._-]{20,}/i },
  { name: 'Connection string password', re: /(?:Password|Pwd)\s*=\s*[^;\s"']{6,}/i },
  { name: 'Generic API secret assignment', re: /\b(?:api_key|api_secret|client_secret|secret_key)\s*[:=]\s*["'][A-Za-z0-9_\-]{12,}["']/i },
];

export function collectFilesRecursive(dir, baseDir = dir) {
  const results = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFilesRecursive(full, baseDir));
    } else if (entry.isFile()) {
      results.push(relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

export function computeDirectoryHash(dir) {
  const hash = createHash('sha256');
  const files = collectFilesRecursive(dir);
  for (const rel of files) {
    if (rel === 'manifest.json') {
      // Hash manifest without volatile sha256 self-field so hashes are stable.
      const raw = JSON.parse(readFileSync(join(dir, rel), 'utf8'));
      const { sha256: _ignored, ...rest } = raw;
      hash.update(rel + '\0' + JSON.stringify(rest) + '\0');
    } else {
      hash.update(rel + '\0');
      hash.update(readFileSync(join(dir, rel)));
      hash.update('\0');
    }
  }
  return hash.digest('hex');
}

export function scanTextForSecrets(text, fileLabel = 'content') {
  const findings = [];
  for (const pattern of SECRET_PATTERNS) {
    if (pattern.re.test(text)) {
      findings.push(`${fileLabel}: potential secret detected (${pattern.name})`);
    }
  }
  return findings;
}

export function validateKitDir(kitDir) {
  const errors = [];
  const warnings = [];
  const absDir = resolve(kitDir);

  if (!existsSync(absDir) || !statSync(absDir).isDirectory()) {
    return { valid: false, errors: [`Directory not found: ${absDir}`], warnings, sha256: null, estimatedTokens: 0 };
  }

  let manifest = null;
  let capabilities = null;
  const context = isContextFolder(absDir);

  if (context) {
    const read = readContextFolder(absDir);
    errors.push(...read.errors);
    manifest = read.manifest;
    capabilities = read.capabilities;
  } else {
    for (const file of REQUIRED_KIT_FILES) {
      if (!existsSync(join(absDir, file))) {
        errors.push(`Missing required file: ${file}`);
      }
    }

    if (existsSync(join(absDir, 'manifest.json'))) {
      try {
        manifest = JSON.parse(readFileSync(join(absDir, 'manifest.json'), 'utf8'));
      } catch (err) {
        errors.push(`manifest.json: invalid JSON (${err.message})`);
      }
    }
    if (existsSync(join(absDir, 'capabilities.json'))) {
      try {
        capabilities = JSON.parse(readFileSync(join(absDir, 'capabilities.json'), 'utf8'));
      } catch (err) {
        errors.push(`capabilities.json: invalid JSON (${err.message})`);
      }
    }
  }

  const mLabel = context ? 'overview.md' : 'manifest.json';
  const cLabel = context ? 'capabilities.md' : 'capabilities.json';
  if (manifest) {
    if (manifest.schemaVersion !== 1) errors.push(`${mLabel}: schemaVersion must be 1`);
    if (typeof manifest.systemId !== 'string' || !SLUG_RE.test(manifest.systemId)) {
      errors.push(`${mLabel}: systemId must be a valid kebab-case slug`);
    }
    if (typeof manifest.version !== 'string' || !SEMVER_RE.test(manifest.version)) {
      errors.push(`${mLabel}: version must be valid semver`);
    }
    if (typeof manifest.name !== 'string' || !manifest.name.trim()) {
      errors.push(`${mLabel}: name is required`);
    }
    if (typeof manifest.owner !== 'string' || !manifest.owner.trim()) {
      errors.push(`${mLabel}: owner is required`);
    }
    if (typeof manifest.summary !== 'string' || !manifest.summary.trim()) {
      errors.push(`${mLabel}: summary is required`);
    }
    if (Array.isArray(manifest.screenshots)) {
      for (const shot of manifest.screenshots) {
        if (!shot?.id || !shot?.file || !shot?.title) {
          errors.push(`${mLabel}: every screenshot entry requires id, file, and title`);
          continue;
        }
        const shotPath = join(absDir, shot.file);
        if (!existsSync(shotPath)) {
          errors.push(`${mLabel}: referenced screenshot file missing: ${shot.file}`);
        }
      }
    }
  }

  if (capabilities) {
    if (capabilities.schemaVersion !== 1) errors.push(`${cLabel}: schemaVersion must be 1`);
    if (manifest && capabilities.systemId !== manifest.systemId) {
      errors.push(`${cLabel}: systemId '${capabilities.systemId}' does not match manifest '${manifest.systemId}'`);
    }
    if (manifest && capabilities.version !== manifest.version) {
      errors.push(`${cLabel}: version '${capabilities.version}' does not match manifest '${manifest.version}'`);
    }
    if (!Array.isArray(capabilities.capabilities)) {
      errors.push(`${cLabel}: capabilities must be an array`);
    } else {
      for (const cap of capabilities.capabilities) {
        if (!CAP_ID_RE.test(cap.id ?? '')) {
          errors.push(`${cLabel}: invalid capability id '${cap.id}' (expected cap.<system>.<slug>)`);
        }
        if (!['supported', 'beta', 'partial', 'deprecated'].includes(cap.status)) {
          errors.push(`${cLabel}: invalid status '${cap.status}' on '${cap.id}'`);
        }
      }
    }
    if (!Array.isArray(capabilities.knownGaps)) {
      errors.push(`${cLabel}: knownGaps must be an array`);
    } else {
      for (const gap of capabilities.knownGaps) {
        if (!GAP_ID_RE.test(gap.id ?? '')) {
          errors.push(`${cLabel}: invalid gap id '${gap.id}' (expected gap.<system>.<slug>)`);
        }
      }
    }
  }

  let totalTextChars = 0;
  for (const rel of collectFilesRecursive(absDir)) {
    if (rel.endsWith('.md') || rel.endsWith('.json') || rel.endsWith('.txt') || rel.endsWith('.svg')) {
      const content = readFileSync(join(absDir, rel), 'utf8');
      totalTextChars += content.length;
      errors.push(...scanTextForSecrets(content, rel));
    }
  }

  const estimatedTokens = Math.ceil(totalTextChars / 4);
  if (estimatedTokens > MAX_RECOMMENDED_TOKENS) {
    warnings.push(`Estimated token size (${estimatedTokens}) exceeds recommended budget (${MAX_RECOMMENDED_TOKENS}); consider summarizing verbose sections.`);
  }

  const sha256 = errors.length === 0 ? computeDirectoryHash(absDir) : null;
  return {
    valid: errors.length === 0,
    errors,
    warnings,
    sha256,
    estimatedTokens,
    manifest,
    capabilities,
  };
}

/** The capabilities record of a kit folder or a context folder. */
export function loadCapabilities(dir) {
  return isContextFolder(dir) ? readContextFolder(dir).capabilities : JSON.parse(readFileSync(join(dir, 'capabilities.json'), 'utf8'));
}

export function diffCapabilities(oldCaps, newCaps) {
  const oldById = new Map((oldCaps?.capabilities ?? []).map((c) => [c.id, c]));
  const newById = new Map((newCaps?.capabilities ?? []).map((c) => [c.id, c]));
  const oldGaps = new Map((oldCaps?.knownGaps ?? []).map((g) => [g.id, g]));
  const newGaps = new Map((newCaps?.knownGaps ?? []).map((g) => [g.id, g]));

  const addedCapabilities = [];
  const changedCapabilities = [];
  const removedCapabilities = [];

  for (const [id, next] of newById) {
    if (!oldById.has(id)) {
      addedCapabilities.push(next);
    } else {
      const prev = oldById.get(id);
      if (JSON.stringify(prev) !== JSON.stringify(next)) {
        changedCapabilities.push({ id, name: next.name, before: prev, after: next });
      }
    }
  }
  for (const [id, prev] of oldById) {
    if (!newById.has(id)) removedCapabilities.push(prev);
  }

  const closedGaps = [];
  const addedGaps = [];
  for (const [id, prev] of oldGaps) {
    if (!newGaps.has(id)) closedGaps.push(prev);
  }
  for (const [id, next] of newGaps) {
    if (!oldGaps.has(id)) addedGaps.push(next);
  }

  return {
    fromVersion: oldCaps?.version ?? null,
    toVersion: newCaps?.version ?? null,
    addedCapabilities,
    changedCapabilities,
    removedCapabilities,
    closedGaps,
    addedGaps,
  };
}

export function synthesizeCrossSystem(systemRecords) {
  const namesById = new Map(systemRecords.map((s) => [s.manifest.systemId, s.manifest.name]));
  const edges = [];
  const edgeKeys = new Set();

  for (const sys of systemRecords) {
    const srcId = sys.manifest.systemId;
    for (const integration of sys.capabilities?.integrations ?? []) {
      const dstId = integration.targetSystemId;
      const key = `${srcId}->${dstId}:${integration.direction}:${integration.mechanism ?? ''}`;
      if (edgeKeys.has(key)) continue;
      edgeKeys.add(key);
      edges.push({
        from: srcId,
        to: dstId,
        direction: integration.direction,
        mechanism: integration.mechanism ?? 'Integration',
        sharedIdentifiers: integration.sharedIdentifiers ?? [],
        summary: integration.summary,
      });
    }
  }

  const mermaidLines = ['flowchart LR'];
  for (const sys of systemRecords) {
    const id = sys.manifest.systemId.replace(/-/g, '_');
    const label = `${sys.manifest.name} (${sys.manifest.version})`.replace(/"/g, "'");
    mermaidLines.push(`    ${id}["${label}"]`);
  }
  for (const edge of edges) {
    const fromNode = edge.from.replace(/-/g, '_');
    const toNode = edge.to.replace(/-/g, '_');
    if (!namesById.has(edge.to)) {
      mermaidLines.push(`    ${toNode}["${edge.to} (External)"]`);
    }
    const arrow = edge.direction === 'bidirectional' ? '<-->' : edge.direction === 'inbound' ? '<--' : '-->';
    const idsText = edge.sharedIdentifiers.length ? ` (${edge.sharedIdentifiers.join(', ')})` : '';
    const label = `${edge.mechanism}${idsText}`.replace(/"/g, "'");
    mermaidLines.push(`    ${fromNode} ${arrow}|"${label}"| ${toNode}`);
  }

  const landscapeSections = [
    '# Cross-System Landscape (Auto-Synthesized)',
    '',
    `Automatically synthesized from ${systemRecords.length} bundled system context packages.`,
    '',
    '```mermaid',
    ...mermaidLines,
    '```',
    '',
    '## Declared Integrations',
    '',
  ];
  if (edges.length === 0) {
    landscapeSections.push('No cross-system integrations were declared between the bundled systems.');
  } else {
    for (const edge of edges) {
      const fromName = namesById.get(edge.from) ?? edge.from;
      const toName = namesById.get(edge.to) ?? edge.to;
      const ids = edge.sharedIdentifiers.length ? ` Shared identifiers: ${edge.sharedIdentifiers.join(', ')}.` : '';
      landscapeSections.push(`- **${fromName}** (${edge.direction}) **${toName}** via ${edge.mechanism}: ${edge.summary}${ids}`);
    }
  }

  const conceptMap = new Map();
  for (const sys of systemRecords) {
    const sysName = sys.manifest.name;
    const sysId = sys.manifest.systemId;
    for (const concept of sys.capabilities?.concepts ?? []) {
      const key = concept.name.trim().toLowerCase();
      if (!conceptMap.has(key)) {
        conceptMap.set(key, {
          name: concept.name,
          identifier: concept.identifier ?? '',
          systems: [],
          definitions: [],
        });
      }
      const entry = conceptMap.get(key);
      if (!entry.identifier && concept.identifier) entry.identifier = concept.identifier;
      entry.systems.push(`${sysName} (${sysId})`);
      entry.definitions.push(`${sysName}: ${concept.definition}`);
    }
  }

  const sharedEntries = [...conceptMap.values()].sort((a, b) => b.systems.length - a.systems.length || a.name.localeCompare(b.name));
  const sharedLines = [
    '# Shared Concepts & Identifiers (Auto-Synthesized)',
    '',
    '| Concept | Identifier Format | Appears In | Notes |',
    '| --- | --- | --- | --- |',
  ];
  for (const item of sharedEntries) {
    const idCol = item.identifier ? `\`${item.identifier}\`` : '—';
    sharedLines.push(`| ${item.name} | ${idCol} | ${item.systems.join(', ')} | ${item.definitions.join(' / ')} |`);
  }

  return {
    edges,
    sharedConcepts: sharedEntries,
    landscapeMd: landscapeSections.join('\n') + '\n',
    sharedConceptsMd: sharedLines.join('\n') + '\n',
  };
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildOfflineViewerHtml({ workspaceName, manifest, systemRecords, crossSystem, articles = [] }) {
  const systemCards = systemRecords
    .map((sys) => {
      const caps = (sys.capabilities?.capabilities ?? [])
        .map(
          (c) =>
            `<li><strong>${escapeHtml(c.name)}</strong> <code>${escapeHtml(c.id)}</code> <span class="badge">${escapeHtml(c.status)}</span><p>${escapeHtml(c.summary)}</p></li>`,
        )
        .join('');
      const gaps = (sys.capabilities?.knownGaps ?? [])
        .map(
          (g) =>
            `<li><strong>${escapeHtml(g.name)}</strong> <code>${escapeHtml(g.id)}</code><p>${escapeHtml(g.summary)}</p>${g.workaround ? `<p class="muted">Workaround: ${escapeHtml(g.workaround)}</p>` : ''}</li>`,
        )
        .join('');
      const shots = (sys.manifest.screenshots ?? [])
        .map(
          (shot) =>
            `<figure class="shot"><img src="systems/${escapeHtml(sys.manifest.systemId)}/${escapeHtml(shot.file)}" alt="${escapeHtml(shot.title)}" /><figcaption><strong>${escapeHtml(shot.title)}</strong> — ${escapeHtml(shot.caption)}</figcaption></figure>`,
        )
        .join('');

      return `<section class="card" id="sys-${escapeHtml(sys.manifest.systemId)}">
        <div class="row">
          <h2>${escapeHtml(sys.manifest.name)}</h2>
          <span class="badge">v${escapeHtml(sys.manifest.version)}</span>
        </div>
        <p class="muted">Owner: ${escapeHtml(sys.manifest.owner)} · Domain: ${escapeHtml(sys.manifest.domain ?? 'General')} · Updated: ${escapeHtml(sys.manifest.generatedAt)}</p>
        <p>${escapeHtml(sys.manifest.summary)}</p>
        ${sys.manifest.sharePointUrl ? `<p><a href="${escapeHtml(sys.manifest.sharePointUrl)}" target="_blank" rel="noopener">Open shared folder link</a></p>` : ''}
        <h3>Capabilities</h3>
        <ul>${caps || '<li class="muted">No capabilities listed.</li>'}</ul>
        <h3>Known Gaps</h3>
        <ul>${gaps || '<li class="muted">No known gaps listed.</li>'}</ul>
        ${shots ? `<h3>Screenshots</h3><div class="shots">${shots}</div>` : ''}
      </section>`;
    })
    .join('\n');

  const articleCards = articles
    .map(
      (a) =>
        `<section class="card"><h2>${escapeHtml(a.title)}</h2><p class="muted">${escapeHtml(a.category)} · v${escapeHtml(a.version)} · ${escapeHtml(a.owner)}</p><p>${escapeHtml(a.summary)}</p></section>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(workspaceName)} — Offline Knowledge Base Viewer</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, -apple-system, sans-serif; }
  body { max-width: 980px; margin: 0 auto; padding: 24px; line-height: 1.5; background: Canvas; color: CanvasText; }
  .card { border: 1px solid GrayText; border-radius: 10px; padding: 18px; margin-bottom: 18px; }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .badge { border: 1px solid GrayText; border-radius: 999px; padding: 2px 10px; font-size: 0.8rem; }
  .muted { opacity: 0.78; font-size: 0.92rem; }
  .shots { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; }
  .shot { margin: 0; border: 1px solid GrayText; border-radius: 8px; padding: 10px; }
  .shot img { width: 100%; height: auto; border-radius: 4px; }
  code { font-family: ui-monospace, monospace; font-size: 0.88em; }
  pre { overflow-x: auto; padding: 12px; border: 1px solid GrayText; border-radius: 8px; }
</style>
</head>
<body>
  <header class="card">
    <h1>${escapeHtml(workspaceName)}</h1>
    <p class="muted">Offline Knowledge Base Bundle · Generated ${escapeHtml(manifest.generatedAt)} · ${manifest.systems.length} system(s)</p>
    <p>Open this folder in <strong>Claude Desktop</strong> or <strong>Claude Code</strong> to ask what is possible, what is missing, or draft a new intent grounded in these versions.</p>
  </header>
  ${systemCards}
  ${crossSystem ? `<section class="card"><h2>Cross-System Landscape</h2><pre>${escapeHtml(crossSystem.landscapeMd)}</pre></section>` : ''}
  ${articleCards ? `<section><h2>Knowledge Base Articles</h2>${articleCards}</section>` : ''}
</body>
</html>`;
}

export function buildWorkspaceDirectory({
  workspaceName,
  systemDirs,
  articleFiles = [],
  outDir,
  portalUrl = '',
  freshnessEndpoint = '/api/modules/knowledge/freshness',
}) {
  const absOut = resolve(outDir);
  mkdirSync(absOut, { recursive: true });

  const systemRecords = [];
  for (const dir of systemDirs) {
    const check = validateKitDir(dir);
    if (!check.valid) {
      throw new Error(`Invalid kit at ${dir}: ${check.errors.join('; ')}`);
    }
    const sysId = check.manifest.systemId;
    const targetSysDir = join(absOut, 'systems', sysId);
    for (const rel of collectFilesRecursive(dir)) {
      const dest = join(targetSysDir, rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(dir, rel), dest);
    }
    systemRecords.push({
      manifest: { ...check.manifest, sha256: check.sha256 },
      capabilities: check.capabilities,
      sha256: check.sha256,
    });
  }

  // Copy CLAUDE.md template and consumer skills into .claude/skills/
  const claudeTemplate = join(KNOWLEDGE_ROOT, 'templates', 'CLAUDE.md');
  if (existsSync(claudeTemplate)) {
    copyFileSync(claudeTemplate, join(absOut, 'CLAUDE.md'));
  }
  const consumerSkillsRoot = existsSync(join(KNOWLEDGE_ROOT, 'skills', 'consumer'))
    ? join(KNOWLEDGE_ROOT, 'skills', 'consumer')
    : join(KNOWLEDGE_ROOT, 'consumer-skills');
  if (existsSync(consumerSkillsRoot)) {
    for (const rel of collectFilesRecursive(consumerSkillsRoot)) {
      const dest = join(absOut, '.claude', 'skills', rel);
      mkdirSync(dirname(dest), { recursive: true });
      copyFileSync(join(consumerSkillsRoot, rel), dest);
    }
  }

  let crossSystem = null;
  if (systemRecords.length > 1) {
    crossSystem = synthesizeCrossSystem(systemRecords);
    mkdirSync(join(absOut, 'cross-system'), { recursive: true });
    writeFileSync(join(absOut, 'cross-system', 'landscape.md'), crossSystem.landscapeMd, 'utf8');
    writeFileSync(join(absOut, 'cross-system', 'shared-concepts.md'), crossSystem.sharedConceptsMd, 'utf8');
  }

  const articles = [];
  for (const artFile of articleFiles) {
    const parsed = JSON.parse(readFileSync(artFile, 'utf8'));
    const artHash = createHash('sha256').update(JSON.stringify(parsed)).digest('hex');
    mkdirSync(join(absOut, 'articles'), { recursive: true });
    writeFileSync(join(absOut, 'articles', `${parsed.articleId}.md`), parsed.bodyMarkdown, 'utf8');
    articles.push({ ...parsed, sha256: artHash });
  }

  const workspaceManifest = {
    schemaVersion: 1,
    workspaceName,
    generatedAt: new Date().toISOString(),
    ...(portalUrl ? { portalUrl } : {}),
    freshnessEndpoint,
    systems: systemRecords.map((s) => ({
      systemId: s.manifest.systemId,
      name: s.manifest.name,
      version: s.manifest.version,
      sha256: s.sha256,
      generatedAt: s.manifest.generatedAt,
      freshnessSlaDays: s.manifest.freshnessSlaDays,
      ...(s.manifest.sharePointUrl ? { sharePointUrl: s.manifest.sharePointUrl } : {}),
    })),
    ...(articles.length
      ? {
          articles: articles.map((a) => ({
            articleId: a.articleId,
            title: a.title,
            version: a.version,
            sha256: a.sha256,
          })),
        }
      : {}),
  };

  writeFileSync(join(absOut, 'workspace-manifest.json'), JSON.stringify(workspaceManifest, null, 2) + '\n', 'utf8');
  writeFileSync(
    join(absOut, 'index.html'),
    buildOfflineViewerHtml({ workspaceName, manifest: workspaceManifest, systemRecords, crossSystem, articles }),
    'utf8',
  );

  return { outDir: absOut, manifest: workspaceManifest, crossSystem };
}

// CLI entrypoint when executed directly.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...args] = process.argv.slice(2);
  if (cmd === 'validate' && args[0]) {
    const result = validateKitDir(args[0]);
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.valid ? 0 : 1);
  } else if (cmd === 'diff' && args[0] && args[1]) {
    const oldCaps = loadCapabilities(args[0]);
    const newCaps = loadCapabilities(args[1]);
    console.log(JSON.stringify(diffCapabilities(oldCaps, newCaps), null, 2));
  } else if (cmd === 'build-workspace' && args.length >= 3) {
    const [workspaceName, outDir, ...systemDirs] = args;
    const built = buildWorkspaceDirectory({ workspaceName, outDir, systemDirs });
    console.log(JSON.stringify({ outDir: built.outDir, systems: built.manifest.systems.length }, null, 2));
  } else {
    console.error('Usage: kit-engine.mjs <validate <dir> | diff <oldDir> <newDir> | build-workspace <name> <outDir> <sysDir...>>');
    process.exit(2);
  }
}
