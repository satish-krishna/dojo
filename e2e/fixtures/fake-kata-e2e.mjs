#!/usr/bin/env node
/**
 * Deterministic Kata 4.8.0 CLI double for Dojo full-stack Playwright E2E tests.
 *
 * - Supports `kata changes ready|repo|show|context|diff|set|delete|check|runspec` with
 *   per-repository mutable state stored inside `<repo>/.git/fake-kata-e2e-state.json`.
 * - Supports `kata catalog`, `kata preview`, `kata validate`, and streaming `kata run`
 *   with interactive `ask_user` (`ask.requested` -> `answer q1 ...`) and `approve_tool`
 *   (`permission.requested` -> `decide p1 allow|deny`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const [, , cmd, ...rest] = process.argv;

function statePath(root) {
  return join(root, '.git', 'fake-kata-e2e-state.json');
}

function defaultState(root) {
  return {
    root,
    branch: 'main',
    systems: [
      {
        name: 'sample-api',
        contexts: [
          {
            repository: 'sample-service',
            path: 'intent/sample-api/context/sample-service/overview.md',
            sourceCommit: 'abc1234',
            date: '2026-12-08',
            freshness: { kind: 'fresh' },
          },
        ],
        changes: [
          {
            system: 'sample-api',
            change: 'add-health-probe',
            title: 'Add fictional health probe endpoint',
            author: 'Alex Rivera',
            date: '2026-12-09',
            scope: 'service',
            stage: 'intentDraft',
            tasks: { total: 0, done: 0, blocked: 0 },
            openFindings: 0,
            runPrefix: 'hoshin-sample-api-add-health-probe',
            completed: false,
            deletable: true,
            intentStatus: 'draft',
          },
        ],
      },
    ],
  };
}

function loadState(root) {
  const file = statePath(root);
  if (existsSync(file)) {
    return JSON.parse(readFileSync(file, 'utf8'));
  }
  const initial = defaultState(root);
  try {
    writeFileSync(file, JSON.stringify(initial, null, 2));
  } catch {
    // Non-git folder fallback.
  }
  return initial;
}

function saveState(root, state) {
  try {
    writeFileSync(statePath(root), JSON.stringify(state, null, 2));
  } catch {
    // Ignore when .git does not exist.
  }
}

function toRepoView(state) {
  return {
    root: state.root,
    branch: state.branch,
    systems: state.systems.map((sys) => ({
      name: sys.name,
      contexts: sys.contexts,
      changes: sys.changes.map(({ intentStatus: _ignored, ...row }) => row),
    })),
  };
}

function findChange(state, system, change) {
  const sys = state.systems.find((s) => s.name === system);
  const entry = sys?.changes.find((c) => c.change === change);
  return { sys, entry };
}

function toChangeView(state, system, change) {
  const { entry } = findChange(state, system, change);
  if (!entry) {
    process.stderr.write(`error: change ${system}/${change} not found\n`);
    process.exit(1);
  }
  const { intentStatus, ...row } = entry;
  const accepted = intentStatus === 'accepted';
  const actions = accepted
    ? ['writeSpec', 'reviseIntent']
    : ['acceptIntent', 'reviseIntent', 'rejectIntent'];
  const offers = accepted
    ? [
        { action: 'writeSpec', run: true, note: 'optional' },
        { action: 'reviseIntent', run: true, note: 'required' },
      ]
    : [
        { action: 'acceptIntent', run: false, note: 'none' },
        { action: 'reviseIntent', run: true, note: 'required' },
        { action: 'rejectIntent', run: false, note: 'none' },
      ];
  return {
    row,
    folder: `intent/${system}/${change}`,
    intent: {
      title: row.title,
      author: row.author,
      date: row.date,
      scope: row.scope,
      status: intentStatus,
    },
    intentDocument: {
      path: `intent/${system}/${change}/intent.md`,
      markdown: `# ${row.title}\n\nClearly marked fictional change intent for Dojo E2E tests.\n`,
    },
    spec: null,
    specDocument: null,
    plan: null,
    planDocument: null,
    tasks: [],
    unplanned: [],
    unreadLogLines: [],
    review: null,
    reviewDocument: null,
    actions,
    offers,
    steps: [
      { name: 'intent', state: accepted ? 'done' : 'current' },
      { name: 'spec', state: accepted ? 'current' : 'ahead' },
      { name: 'plan', state: 'ahead' },
      { name: 'build', state: 'ahead' },
      { name: 'review', state: 'ahead' },
    ],
    runPrefix: row.runPrefix,
  };
}

function handleChanges(args) {
  const [verb, root, ...more] = args;
  switch (verb) {
    case 'ready': {
      process.stdout.write(
        JSON.stringify({
          kind: 'ready',
          pluginDir: '/tmp/hoshin-e2e',
          version: '3.0.0',
          runtime: { kind: 'node', version: process.version },
          git: true,
          gh: true,
        }) + '\n',
      );
      return;
    }
    case 'repo': {
      const state = loadState(root);
      process.stdout.write(JSON.stringify(toRepoView(state)) + '\n');
      return;
    }
    case 'show': {
      const [system, change] = more;
      const state = loadState(root);
      process.stdout.write(JSON.stringify(toChangeView(state, system, change)) + '\n');
      return;
    }
    case 'set': {
      const [system, change, action] = more;
      const state = loadState(root);
      const { entry } = findChange(state, system, change);
      if (!entry) {
        process.stderr.write(`error: change ${system}/${change} not found\n`);
        process.exit(1);
      }
      if (action === 'accept-intent' || action === 'acceptIntent') {
        entry.intentStatus = 'accepted';
        entry.stage = 'intentAccepted';
      } else if (action === 'reject-intent' || action === 'rejectIntent') {
        entry.intentStatus = 'rejected';
      } else {
        process.stderr.write(`error: the change does not offer ${action}\n`);
        process.exit(1);
      }
      saveState(root, state);
      process.stdout.write(JSON.stringify(toChangeView(state, system, change)) + '\n');
      return;
    }
    case 'delete': {
      const [system, change] = more;
      const state = loadState(root);
      const { sys } = findChange(state, system, change);
      if (!sys) {
        process.stderr.write(`error: system ${system} not found\n`);
        process.exit(1);
      }
      sys.changes = sys.changes.filter((c) => c.change !== change);
      saveState(root, state);
      process.stdout.write(JSON.stringify(toRepoView(state)) + '\n');
      return;
    }
    case 'context': {
      const state = loadState(root);
      const knowledge = state.systems.map((sys) => ({
        system: sys.name,
        policies: null,
        repositories: sys.contexts.map((ctx) => ({
          context: ctx,
          files: [
            {
              name: 'overview.md',
              path: ctx.path,
              title: 'Sample Service Overview',
              kind: 'markdown',
              markdown: '# Sample Service Overview\n\nFictional system context for Dojo E2E testing.\n',
            },
          ],
        })),
      }));
      process.stdout.write(JSON.stringify(knowledge) + '\n');
      return;
    }
    case 'diff': {
      process.stdout.write(
        JSON.stringify({
          branch: 'feat/add-health-probe',
          baseBranch: 'origin/main',
          base: 'abc1234',
          files: [
            {
              path: 'src/health.ts',
              status: 'added',
              insertions: 3,
              deletions: 0,
              hunks: [
                {
                  header: '@@ -0,0 +1,3 @@',
                  lines: [
                    { kind: 'added', text: 'export function health() {' },
                    { kind: 'added', text: '  return { ok: true };' },
                    { kind: 'added', text: '}' },
                  ],
                },
              ],
            },
          ],
          insertions: 3,
          deletions: 0,
          tasks: [],
        }) + '\n',
      );
      return;
    }
    case 'check': {
      process.stdout.write('[]\n');
      return;
    }
    case 'runspec': {
      // Extract --system / --change / --action / --context / --new-change flags for a realistic run-spec.
      const isWriteSpec = more.includes('write-spec') || more.includes('writeSpec');
      const isContext = more.includes('--context');
      const task = isWriteSpec ? 'ask' : isContext ? 'ask' : 'ask';
      const systemIdx = more.indexOf('--system');
      const changeIdx = more.indexOf('--change');
      const system = systemIdx >= 0 ? more[systemIdx + 1] : 'sample-api';
      const change = changeIdx >= 0 ? more[changeIdx + 1] : 'add-health-probe';
      const name = isContext
        ? `hoshin-context-${system}`
        : `hoshin-${system}-${change}-spec`;
      process.stdout.write(
        JSON.stringify({
          schema: 1,
          name,
          task,
          workdir: root,
          identity: { mode: 'append', system_prompt: null },
          skills: [],
          plugins: {},
          model: { id: null },
          leash: { max_turns: null, timeout_secs: null, max_budget_usd: null, isolation: 'none' },
          auth: { bare: true, token_env: null },
          interactive: { enabled: true, answer_timeout_secs: null },
          permissions: { mode: 'prompt', allow: [], deny: [], unmatched: 'ask' },
        }) + '\n',
      );
      return;
    }
    default:
      process.stderr.write(`error: unknown changes verb ${verb}\n`);
      process.exit(2);
  }
}

async function handleRun(specFile) {
  const raw = readFileSync(specFile, 'utf8');
  const spec = JSON.parse(raw);
  const task = typeof spec.task === 'string' ? spec.task : '';

  const emit = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');
  emit({
    type: 'run.started',
    spec: spec.name ?? 'e2e-run',
    model: spec.model ?? 'sonnet',
    workdir: spec.workdir ?? '.',
    isolation: 'none',
  });

  if (task === 'ask' || task === 'permission') {
    if (task === 'ask') {
      emit({
        type: 'ask.requested',
        id: 'q1',
        questions: [
          {
            kind: 'select',
            header: 'Probe path',
            question: 'Which HTTP path should the fictional health probe use?',
            options: [{ label: '/healthz' }, { label: '/readyz' }],
            multi_select: false,
            optional: false,
          },
        ],
      });
    } else {
      emit({
        type: 'permission.requested',
        id: 'p1',
        tool: 'Bash',
        input_summary: 'npm test',
      });
    }

    const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
    for await (const line of rl) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (trimmed === 'cancel') {
        emit({ type: 'run.cancelled', exit_code: 130, cost_usd: null, duration_ms: 50 });
        rl.close();
        process.exit(130);
      }
      if (task === 'ask' && trimmed.startsWith('answer q1 ')) {
        const payload = trimmed.slice('answer q1 '.length);
        emit({ type: 'ask.answered', id: 'q1', answers: JSON.parse(payload) });
        rl.close();
        break;
      }
      if (task === 'permission' && trimmed.startsWith('decide p1 ')) {
        const allow = trimmed.slice('decide p1 '.length).startsWith('allow');
        emit({
          type: 'permission.decided',
          id: 'p1',
          tool: 'Bash',
          input_summary: 'npm test',
          allow,
          decided_by: 'operator',
        });
        rl.close();
        break;
      }
    }
  }

  emit({
    type: 'run.completed',
    exit_code: 0,
    is_error: false,
    num_turns: 1,
    cost_usd: 0.01,
    duration_ms: 80,
    result: 'Completed fictional E2E Hoshin run.',
  });
}

switch (cmd) {
  case 'changes':
    handleChanges(rest);
    break;
  case 'catalog':
    process.stdout.write(
      JSON.stringify([
        {
          kind: 'skill',
          name: 'sample-skill',
          source: 'project',
          description: 'Clearly marked sample skill for E2E tests',
          path: '/tmp/sample-skill',
        },
      ]) + '\n',
    );
    break;
  case 'preview':
    process.stdout.write(
      JSON.stringify({
        items: [
          {
            id: 'project:skill:sample-skill',
            kind: 'skill',
            source: 'project',
            name: 'sample-skill',
            detail: 'Clearly marked sample skill for E2E tests',
            path: null,
            brought_by: null,
            lock: null,
            off: false,
            goes_off_with: [],
          },
        ],
        settings: {
          model: { value: 'sonnet', source: 'kata-default' },
          effort: { value: null, source: 'claude-default' },
          permission_posture: { value: 'prompt', source: 'run-spec' },
          empty_room: { value: 'true', source: 'run-spec' },
          answer_deadline: { value: null, source: 'kata-default' },
          time_limit: { value: null, source: 'kata-default' },
          turn_cap: { value: null, source: 'kata-default' },
          spending_ceiling: { value: null, source: 'kata-default' },
        },
        env: [],
        missing: [],
        problems: [],
        empty_room: false,
      }) + '\n',
    );
    break;
  case 'validate': {
    const raw = readFileSync(rest[0], 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed.task) {
      process.stderr.write('error: task is required\n');
      process.exit(1);
    }
    process.stdout.write(`ok: ${rest[0]} valid\n`);
    break;
  }
  case 'run':
    await handleRun(rest[0]);
    break;
  default:
    // Kata.Workflows passes `run` or spec path directly in some modes; support direct spec path fallback.
    if (cmd && existsSync(cmd)) {
      await handleRun(cmd);
    } else {
      process.stderr.write(`error: unknown command ${cmd}\n`);
      process.exit(2);
    }
}
