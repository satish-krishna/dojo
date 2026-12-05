import type { TSESTree } from '@typescript-eslint/utils';
import { createRule } from './create-rule.ts';

// What this forbids, why, and its known blind spots: see
// ../../rules/no-eager-module-import.md.

export type Options = [];
export type MessageIds = 'eagerModuleImport';
export const RULE_NAME = 'no-eager-module-import';

const MODULES_DIR = '/src/app/modules/';

const normalize = (p: string): string => String(p).replaceAll('\\', '/');

/** The module ID a path belongs to (the folder right under src/app/modules/), or null outside every module. */
export function moduleOf(path: string): string | null {
  const p = normalize(path);
  const at = p.indexOf(MODULES_DIR);
  if (at < 0) return null;
  const id = p.slice(at + MODULES_DIR.length).split('/')[0];
  return id ? id : null;
}

/** Resolves a relative specifier against the importing file; bare and aliased specifiers are not module code. */
function resolveSpecifier(fromFile: string, spec: string): string | null {
  if (!spec.startsWith('./') && !spec.startsWith('../')) return null;
  const parts = normalize(fromFile).split('/');
  parts.pop();
  for (const seg of spec.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

type ImportLike = TSESTree.ImportDeclaration | TSESTree.ExportNamedDeclaration | TSESTree.ExportAllDeclaration;

function isTypeOnly(node: ImportLike): boolean {
  if (node.type === 'ImportDeclaration') {
    if (node.importKind === 'type') return true;
    return (
      node.specifiers.length > 0 &&
      node.specifiers.every((s) => s.type === 'ImportSpecifier' && s.importKind === 'type')
    );
  }
  if (node.exportKind === 'type') return true;
  return (
    node.type === 'ExportNamedDeclaration' &&
    node.specifiers.length > 0 &&
    node.specifiers.every((s) => s.exportKind === 'type')
  );
}

export default createRule<Options, MessageIds>({
  name: RULE_NAME,
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow a static import of module code (src/app/modules/<id>/) from outside that module; modules load lazily.',
    },
    schema: [],
    messages: {
      eagerModuleImport:
        "Modules load lazily: '{{source}}' is code of the '{{target}}' module. Load it through BUILT_IN_MODULES (a dynamic import()) or the remote loader, use `import type` for its types, or move shared code to src/app/shared/.",
    },
  },
  defaultOptions: [],
  create(context) {
    const filename = normalize(context.filename ?? '');
    if (!filename.includes('/src/app/')) return {};
    const own = moduleOf(filename);

    function check(node: ImportLike): void {
      if (!node.source || isTypeOnly(node)) return;
      const resolved = resolveSpecifier(filename, node.source.value);
      if (!resolved) return;
      const target = moduleOf(resolved);
      if (target && target !== own) {
        context.report({ node, messageId: 'eagerModuleImport', data: { source: node.source.value, target } });
      }
    }

    return {
      ImportDeclaration: check,
      ExportNamedDeclaration: check,
      ExportAllDeclaration: check,
    };
  },
});
