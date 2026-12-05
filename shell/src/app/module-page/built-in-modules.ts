import type { Type } from '@angular/core';

/** How the module page hosts a built-in module: `workspace` gives it the whole page, `framed` keeps the shell's frame. */
export type BuiltInModuleLayout = 'workspace' | 'framed';

export interface BuiltInModule {
  readonly layout: BuiltInModuleLayout;
  /** Loads the module's root component. Always a dynamic import, so a module is a chunk of its own. */
  readonly load: () => Promise<Type<unknown>>;
}

/**
 * The modules that ship inside the shell, keyed by module ID. This is the only door into `src/app/modules/`: each
 * entry is a dynamic `import()`, so no module code reaches the initial bundle or another module's chunk. The
 * `lazy/no-eager-module-import` lint rule fails any static import of module code from outside its folder, and
 * `check:bundles` fails if module code reaches the initial bundle anyway. Whether a deployment shows a module is
 * still data (`modules.json`); an external module comes through the remote loader instead.
 */
export const BUILT_IN_MODULES: Readonly<Record<string, BuiltInModule>> = {
  knowledge: {
    layout: 'workspace',
    load: () => import('../modules/knowledge/knowledge-workspace/knowledge-workspace').then((m) => m.KnowledgeWorkspace),
  },
  gate: {
    layout: 'framed',
    load: () => import('../modules/gate/gate-inbox/gate-inbox').then((m) => m.GateInbox),
  },
};
