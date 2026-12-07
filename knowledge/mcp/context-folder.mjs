/**
 * Reads a repository's context folder, the one set of business docs a repository keeps
 * (`intent/<system>/context/<repository>/`, written by the hoshin context skill, laid out in hoshin's
 * `tools/GRAMMAR.md`, section Context), into the manifest and capabilities records the Knowledge Base works with.
 * Nothing is generated or written: the folder is read as it is. Uses only Node.js built-in modules.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The files every context folder holds; `workflows.md` and `screenshots/` are optional. */
export const CONTEXT_REQUIRED_FILES = [
  'overview.md',
  'rules.md',
  'capabilities.md',
  'data-and-concepts.md',
  'integrations.md',
  'constraints-and-gaps.md',
];

const EMPTY = /^(?:|-|—|–|none\.?)$/i;

/** True when `dir` is a context folder: it has `overview.md` and no kit `manifest.json`. */
export function isContextFolder(dir) {
  return existsSync(join(dir, 'overview.md')) && !existsSync(join(dir, 'manifest.json'));
}

/** Splits `---` front matter from a Markdown document. Returns `{ data, body }`; `data` is `{}` when there is none. */
export function splitFrontMatter(text) {
  const normalized = text.replace(/\r\n?/g, '\n');
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!m) return { data: {}, body: normalized };
  return { data: parseSimpleYaml(m[1]), body: normalized.slice(m[0].length) };
}

/**
 * The small YAML subset a context folder's front matter uses: `key: value` pairs, a quoted or inline-list value
 * (`[a, b]`), and one level of nested `key:` maps (such as `distribution:`). Comments and blank lines are skipped.
 */
export function parseSimpleYaml(text) {
  const data = {};
  let nested = null;
  for (const raw of text.split('\n')) {
    if (!raw.trim() || raw.trim().startsWith('#')) continue;
    const indented = /^\s+/.test(raw);
    const m = /^\s*([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(raw);
    if (!m) continue;
    const [, key, rest] = m;
    if (indented && nested) {
      nested[key] = scalar(rest);
      continue;
    }
    if (rest.trim() === '') {
      nested = {};
      data[key] = nested;
    } else {
      nested = null;
      data[key] = scalar(rest);
    }
  }
  return data;
}

function scalar(value) {
  const v = value.trim();
  if (/^\[.*\]$/.test(v)) return v.slice(1, -1).split(',').map((x) => unquote(x.trim())).filter((x) => x !== '');
  return unquote(v);
}

function unquote(v) {
  return /^(["']).*\1$/.test(v) ? v.slice(1, -1) : v;
}

/** The cells of one Markdown table line, split on pipes that are not escaped. */
function cellsOf(line) {
  const inner = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

/** The body of the `## <title>` section: its lines up to the next `#` or `##` heading, outside fenced blocks. */
export function sectionLines(body, title) {
  const lines = body.split('\n');
  let fenced = false;
  let inside = false;
  const out = [];
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    if (!fenced && /^#{1,2}\s/.test(line)) {
      if (inside) break;
      inside = new RegExp(`^##\\s+${title}\\s*$`).test(line);
      continue;
    }
    if (inside) out.push(fenced ? '' : line);
  }
  return out;
}

/** The rows of the first table in a section, as objects keyed by the header cells. `[]` for `None.` or no table. */
export function sectionTable(body, title) {
  const lines = sectionLines(body, title);
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!lines[i].trim().startsWith('|') || !/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/.test(lines[i + 1].trim())) continue;
    const header = cellsOf(lines[i]);
    const rows = [];
    for (let j = i + 2; j < lines.length && lines[j].trim().startsWith('|'); j++) {
      const cells = cellsOf(lines[j]);
      rows.push(Object.fromEntries(header.map((h, k) => [h, cells[k] ?? ''])));
    }
    return rows;
  }
  return [];
}

/** The first paragraph of a section, as one line. */
function firstParagraph(body, title) {
  const out = [];
  for (const line of sectionLines(body, title)) {
    if (line.trim() === '') {
      if (out.length) break;
      continue;
    }
    out.push(line.trim());
  }
  return out.join(' ');
}

const list = (cell, sep = /\s*,\s*/) => (EMPTY.test((cell ?? '').trim()) ? [] : cell.split(sep).map((x) => x.trim().replace(/^`|`$/g, '')).filter(Boolean));
const text = (cell) => (EMPTY.test((cell ?? '').trim()) ? null : cell.trim());
const slugOf = (id, prefix) => id.replace(new RegExp(`^${prefix}\\.`), '');
const stem = (file) => file.replace(/^screenshots\//, '').replace(/\.[^.]+$/, '');

/** The version of a context folder: its `version` front matter, else its `date` as `YYYY.M.D`, which sorts by date. */
export function contextVersion(data) {
  if (typeof data.version === 'string' && data.version.trim()) return data.version.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(data.date ?? '').trim());
  return m ? `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}` : '0.0.0';
}

/**
 * Reads a context folder. Returns `{ manifest, capabilities, markdownFiles, errors }`: the records the Knowledge Base
 * works with, every Markdown file of the folder by name (overview.md without its front matter), and the problems that
 * stop the folder from being read (a missing required file or front matter field).
 */
export function readContextFolder(dir) {
  const errors = [];
  for (const file of CONTEXT_REQUIRED_FILES) {
    if (!existsSync(join(dir, file))) errors.push(`Missing required context file: ${file}`);
  }
  const read = (file) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8').replace(/\r\n?/g, '\n') : '');
  const { data, body: overview } = splitFrontMatter(read('overview.md'));
  for (const field of ['system', 'repository', 'source_commit', 'date']) {
    if (typeof data[field] !== 'string' || !data[field].trim()) errors.push(`overview.md: front matter lacks ${field}`);
  }

  const systemId = String(data.repository ?? '').trim();
  const system = String(data.system ?? '').trim();
  const version = contextVersion(data);

  const rules = new Map(sectionTable(read('rules.md'), 'Rules the system enforces').map((r) => [r['#'], r.Rule]));
  const screenshotsByFile = new Map();
  const capabilities = sectionTable(read('capabilities.md'), 'Capabilities').map((row) => {
    const id = `cap.${systemId}.${slugOf(row.ID, 'cap')}`;
    const shots = list(row.Screenshots);
    for (const f of shots) {
      const entry = screenshotsByFile.get(f) ?? { file: f, capabilityIds: [], caption: row.Capability };
      entry.capabilityIds.push(id);
      screenshotsByFile.set(f, entry);
    }
    const cited = [...new Set(Object.values(row).join(' ').match(/\bC\d+\b/g) ?? [])];
    return {
      id,
      name: row.Capability,
      domain: String(data.domain ?? system),
      status: row.Status,
      summary: row.Capability,
      actors: list(row.Actors),
      rules: cited.filter((c) => rules.has(c)).map((c) => `${c}: ${rules.get(c)}`),
      limits: list(row.Limits, /\s*;\s*/),
      relatedSystems: list(row['Related systems']),
      sharedConcepts: [],
      screenshotIds: shots.map(stem),
    };
  });

  const gapsBody = read('constraints-and-gaps.md');
  const knownGaps = sectionTable(gapsBody, 'Known gaps').map((row) => ({
    id: `gap.${systemId}.${slugOf(row.ID, 'gap')}`,
    name: row.Gap,
    summary: row.Gap,
    workaround: text(row.Workaround),
    relatedSystems: [],
  }));
  const integrations = sectionTable(read('integrations.md'), 'Integrations').map((row) => ({
    targetSystemId: row.System,
    direction: row.Direction === 'both' ? 'bidirectional' : row.Direction,
    mechanism: text(row.Mechanism) ?? 'Integration',
    sharedIdentifiers: list(row['Shared identifiers']),
    summary: row.Purpose,
  }));
  const concepts = sectionTable(read('data-and-concepts.md'), 'Domain terms').map((row) => ({
    name: row.Term,
    identifier: text(row.Identifier),
    definition: row.Meaning,
  }));

  const screenshots = [...screenshotsByFile.values()].map((s) => ({
    id: stem(s.file),
    file: `screenshots/${s.file.replace(/^screenshots\//, '')}`,
    title: stem(s.file).replace(/[-_]+/g, ' '),
    caption: s.caption,
    capabilityIds: s.capabilityIds,
  }));

  const manifest = {
    schemaVersion: 1,
    systemId,
    name: String(data.name ?? systemId),
    version,
    owner: String(data.owner ?? system),
    domain: String(data.domain ?? system),
    summary: firstParagraph(overview, 'Purpose'),
    tags: Array.isArray(data.tags) ? data.tags : [system].filter(Boolean),
    sourceCommit: String(data.source_commit ?? ''),
    generatedAt: /^\d{4}-\d{2}-\d{2}$/.test(String(data.date ?? '')) ? `${data.date}T00:00:00Z` : String(data.date ?? ''),
    freshnessSlaDays: Number.parseInt(data.freshness_sla_days ?? '30', 10) || 30,
    ...(data.distribution && typeof data.distribution === 'object' ? { distribution: data.distribution } : {}),
    screenshots,
  };

  const markdownFiles = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    markdownFiles[file] = file === 'overview.md' ? overview : read(file);
  }

  return {
    manifest,
    capabilities: { schemaVersion: 1, systemId, version, capabilities, knownGaps, integrations, concepts },
    markdownFiles,
    errors,
  };
}
