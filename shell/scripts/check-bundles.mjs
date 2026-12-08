import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const STATS_CANDIDATES = [
  resolve(ROOT, 'dist/shell/browser-stats.json'),
  resolve(ROOT, 'dist/shell/stats.json'),
];
const findStatsPath = () => STATS_CANDIDATES.find((candidate) => existsSync(candidate)) ?? null;

const LAZY_CHUNK_WARN_BYTES = 120 * 1024;
const LAZY_CHUNK_ERROR_BYTES = 150 * 1024;
// Dedicated lazy-only third-party studio/editor/graph vendor chunks (never loaded in initial bundle). The agent-runs
// module's run screen package and the diagram and math renderers it loads only when a message carries a diagram or a
// formula count here too.
const STUDIO_VENDOR_ERROR_BYTES = 4500 * 1024;
const STUDIO_VENDOR_INPUT_HINTS = [
  'node_modules/@satish-krishna/shokunin-studio/',
  'node_modules/@satish-krishna/shokunin-client/',
  'node_modules/monaco-editor/',
  'node_modules/@foblex/',
  'node_modules/@dagrejs/',
  'node_modules/jsonc-parser/',
  'node_modules/@satish-krishna/kata-runner/',
  'node_modules/mermaid/',
  'node_modules/@mermaid-js/',
  'node_modules/cytoscape',
  'node_modules/elkjs/',
  'node_modules/katex/',
  'node_modules/chevrotain/',
];

// Modules and heavy SDKs that must stay out of the initial bundle and load lazily on demand.
const FORBIDDEN_INITIAL_INPUTS = [
  'src/app/home/',
  'src/app/module-page/',
  // Every module under src/app/modules/ loads lazily (lint: lazy/no-eager-module-import).
  'src/app/modules/',
  'src/app/shared/shokunin/',
  'src/app/activity/activity-page',
  'src/app/activity/otel-runtime',
  'src/app/settings/settings-page',
  'node_modules/@opentelemetry/',
  'node_modules/@angular/forms/',
  'node_modules/@satish-krishna/shokunin-studio/',
  'node_modules/@satish-krishna/shokunin-client/',
  'node_modules/monaco-editor/',
  'node_modules/@foblex/',
  'node_modules/@satish-krishna/kata-runner/',
  'node_modules/mermaid/',
];

const EXPECTED_LAZY_CHUNKS = [
  { label: 'home', inputHint: 'src/app/home/home.ts' },
  { label: 'module-page', inputHint: 'src/app/module-page/module-page.ts' },
  { label: 'activity-page', inputHint: 'src/app/activity/activity-page.ts' },
  { label: 'otel-runtime', inputHint: 'src/app/activity/otel-runtime.ts' },
  { label: 'settings-page', inputHint: 'src/app/settings/settings-page.ts' },
  { label: 'knowledge module', inputHint: 'src/app/modules/knowledge/knowledge-workspace/knowledge-workspace.ts' },
  { label: 'gate module', inputHint: 'src/app/modules/gate/gate-inbox/gate-inbox.ts' },
  { label: 'workflows module', inputHint: 'src/app/modules/workflows/workflows-module.ts' },
  { label: 'statecharts module', inputHint: 'src/app/modules/statecharts/statecharts-module.ts' },
  { label: 'entities module', inputHint: 'src/app/modules/entities/entities-module.ts' },
  { label: 'runs module', inputHint: 'src/app/modules/runs/runs-module.ts' },
  { label: 'agent-runs module', inputHint: 'src/app/modules/agent-runs/agent-runs-module.ts' },
  { label: 'changes module', inputHint: 'src/app/modules/changes/changes-module.ts' },
];

let statsPath = findStatsPath();
if (!statsPath) {
  execFileSync('npx', ['ng', 'build', '--stats-json'], { cwd: ROOT, stdio: 'inherit' });
  statsPath = findStatsPath();
}
if (!statsPath) {
  console.error(`check:bundles failed: could not find stats JSON at ${STATS_CANDIDATES.join(' or ')}`);
  process.exit(1);
}

const stats = JSON.parse(readFileSync(statsPath, 'utf8'));
const outputs = stats.outputs ?? {};

const entryOutputKey = Object.keys(outputs).find(
  (key) => key.endsWith('.js') && outputs[key].entryPoint === 'src/main.ts',
);

if (!entryOutputKey) {
  console.error('check:bundles failed: could not find main entry output in dist/shell/stats.json');
  process.exit(1);
}

// Collect the transitive set of statically imported initial JS chunks starting from main.ts.
const initialKeys = new Set([entryOutputKey]);
const queue = [entryOutputKey];
while (queue.length > 0) {
  const current = queue.shift();
  const out = outputs[current];
  for (const imp of out?.imports ?? []) {
    if (imp.kind === 'import-statement' && imp.path && outputs[imp.path] && !initialKeys.has(imp.path)) {
      initialKeys.add(imp.path);
      queue.push(imp.path);
    }
  }
}

const errors = [];
const warnings = [];

// 1. Verify no lazy-only module or SDK leaked into any initial JS chunk.
for (const key of initialKeys) {
  const inputFiles = Object.keys(outputs[key].inputs ?? {});
  for (const forbidden of FORBIDDEN_INITIAL_INPUTS) {
    const match = inputFiles.find((file) => file.includes(forbidden));
    if (match) {
      errors.push(`Initial chunk "${key}" eagerly includes "${match}" (forbidden pattern: "${forbidden}").`);
    }
  }
}

// 2. Verify every lazy JS chunk stays within the per-chunk size budget.
const lazyKeys = Object.keys(outputs).filter((key) => key.endsWith('.js') && !initialKeys.has(key));
for (const key of lazyKeys) {
  const bytes = outputs[key].bytes ?? 0;
  const kb = (bytes / 1024).toFixed(2);
  const inputFiles = Object.keys(outputs[key].inputs ?? {});
  const isStudioVendorChunk = inputFiles.some((file) =>
    STUDIO_VENDOR_INPUT_HINTS.some((hint) => file.includes(hint)),
  );
  if (isStudioVendorChunk) {
    if (bytes > STUDIO_VENDOR_ERROR_BYTES) {
      errors.push(
        `Lazy Studio vendor chunk "${key}" is ${kb} kB, exceeding the ${STUDIO_VENDOR_ERROR_BYTES / 1024} kB limit.`,
      );
    }
    continue;
  }
  if (bytes > LAZY_CHUNK_ERROR_BYTES) {
    errors.push(`Lazy chunk "${key}" is ${kb} kB, exceeding the ${LAZY_CHUNK_ERROR_BYTES / 1024} kB limit.`);
  } else if (bytes > LAZY_CHUNK_WARN_BYTES) {
    warnings.push(`Lazy chunk "${key}" is ${kb} kB, above the ${LAZY_CHUNK_WARN_BYTES / 1024} kB warning threshold.`);
  }
}

// 2b. Verify modules stay sealed in the output too: no lazy chunk carries code from two modules.
for (const key of lazyKeys) {
  const ids = new Set(
    Object.keys(outputs[key].inputs ?? {})
      .map((file) => /src\/app\/modules\/([^/]+)\//.exec(file)?.[1])
      .filter(Boolean),
  );
  if (ids.size > 1) {
    errors.push(`Lazy chunk "${key}" mixes code from modules ${[...ids].join(', ')}; modules must not import each other.`);
  }
}

// 3. Verify all expected feature/runtime chunks are emitted as separate lazy chunks.
for (const expected of EXPECTED_LAZY_CHUNKS) {
  const found = lazyKeys.find((key) =>
    Object.keys(outputs[key].inputs ?? {}).some((file) => file.includes(expected.inputHint)),
  );
  if (!found) {
    errors.push(`Expected lazy chunk "${expected.label}" (${expected.inputHint}) was not emitted as a lazy chunk.`);
  }
}

const initialBytes = [...initialKeys].reduce((sum, key) => sum + (outputs[key].bytes ?? 0), 0);
const lazySummary = lazyKeys
  .map((key) => `${key.replace(/^browser\//, '')} (${((outputs[key].bytes ?? 0) / 1024).toFixed(2)} kB)`)
  .join(', ');

console.log(
  `check:bundles: initial JS ${(initialBytes / 1024).toFixed(2)} kB across ${initialKeys.size} chunk(s); ${lazyKeys.length} lazy chunk(s): ${lazySummary}`,
);

for (const warning of warnings) {
  console.warn(`WARN: ${warning}`);
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`ERROR: ${error}`);
  }
  process.exit(1);
}

console.log('check:bundles: all lazy-loading invariants and lazy chunk budgets passed.');
