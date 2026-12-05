import { describe, it, expect, afterAll } from 'vitest';
import { ESLint, Linter } from 'eslint';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import tseslint from 'typescript-eslint';
import lazy from './lazy-module-index.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');

function lint(code, filename) {
  return new Linter({ configType: 'flat', cwd: '/repo' }).verify(
    code,
    [
      {
        files: ['**/*.ts'],
        languageOptions: { parser: tseslint.parser },
        plugins: { lazy },
        rules: { 'lazy/no-eager-module-import': 'error' },
      },
    ],
    filename,
  );
}

const shellFile = '/repo/src/app/module-page/module-page.ts';
const gateFile = '/repo/src/app/modules/gate/gate-inbox/gate-inbox.ts';

describe('lazy/no-eager-module-import', () => {
  it('flags a static import of module code from the shell', () => {
    const messages = lint(`import { GateInbox } from '../modules/gate/gate-inbox/gate-inbox';\n`, shellFile);
    expect(messages.map((m) => m.messageId)).toEqual(['eagerModuleImport']);
    expect(messages[0].message).toContain("'gate' module");
  });

  it('flags a side-effect import and a re-export of module code', () => {
    const code = `import '../modules/knowledge/knowledge.models';\nexport * from '../modules/gate/gate.models';\nexport { GateInbox } from '../modules/gate/gate-inbox/gate-inbox';\n`;
    expect(lint(code, shellFile)).toHaveLength(3);
  });

  it('flags one module importing another', () => {
    const code = `import { KnowledgeOperations } from '../../knowledge/knowledge.operations';\n`;
    expect(lint(code, gateFile).map((m) => m.messageId)).toEqual(['eagerModuleImport']);
  });

  it('allows a dynamic import, type-only imports and imports inside the same module', () => {
    const shell = `import type { GateItem } from '../modules/gate/gate.models';\nimport { type GateDecision } from '../modules/gate/gate.models';\nexport type { GateItem as Item } from '../modules/gate/gate.models';\nconst load = () => import('../modules/gate/gate-inbox/gate-inbox');\n`;
    expect(lint(shell, shellFile)).toEqual([]);
    const own = `import { GateInboxViewModel } from './gate-inbox.view-model';\nimport { SAMPLE_GATE_ITEMS } from '../gate.sample-fallback';\nimport { MarkdownDoc } from '../../../shared/markdown/markdown-doc/markdown-doc';\n`;
    expect(lint(own, gateFile)).toEqual([]);
  });

  it('flags a mixed import that brings in a value along with types', () => {
    const code = `import { type GateItem, SAMPLE_GATE_ITEMS } from '../modules/gate/gate.sample-fallback';\n`;
    expect(lint(code, shellFile)).toHaveLength(1);
  });

  it('ignores files outside src/app and package imports', () => {
    expect(lint(`import { GateInbox } from '../modules/gate/gate-inbox/gate-inbox';\n`, '/repo/scripts/tool.ts')).toEqual([]);
    expect(lint(`import { Component } from '@angular/core';\n`, shellFile)).toEqual([]);
  });

  it('points at a rule document that exists', () => {
    const url = lazy.rules['no-eager-module-import'].meta.docs.url;
    expect(url).toBe('harness/rules/no-eager-module-import.md');
    expect(existsSync(join(repoRoot, url))).toBe(true);
  });
});

describe('eslint.config.mjs enforces lazy/no-eager-module-import', () => {
  const scratch = mkdtempSync(join(here, '.zz-lazy-'));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it('npm run lint reports a static module import', async () => {
    const dir = join(scratch, 'src', 'app', 'module-page');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, 'eager.ts');
    writeFileSync(file, `import { GateInbox } from '../modules/gate/gate-inbox/gate-inbox';\nexport const x = GateInbox;\n`);
    const eslint = new ESLint({ cwd: scratch, overrideConfigFile: join(repoRoot, 'eslint.config.mjs') });
    const [result] = await eslint.lintFiles([file]);
    expect(result.messages.map((m) => m.ruleId)).toContain('lazy/no-eager-module-import');
  });
});
