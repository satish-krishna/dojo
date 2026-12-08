import type { EnvironmentInjector, Type } from '@angular/core';

/**
 * How the module page hosts a built-in module:
 * - `workspace`: gives the module the whole content area with compact padding.
 * - `fullbleed`: constrains the content area as a full-height flex column (for split canvas + editor studios).
 * - `framed`: keeps the shell's breadcrumb and heading frame around the module.
 */
export type BuiltInModuleLayout = 'workspace' | 'fullbleed' | 'framed';

export interface BuiltInModuleMount {
  readonly component: Type<unknown>;
  readonly environmentInjector?: EnvironmentInjector;
}

export interface BuiltInModule {
  readonly layout: BuiltInModuleLayout;
  /** Loads the module's root component (and optional module EnvironmentInjector). Always a dynamic import. */
  readonly load: (parentInjector: EnvironmentInjector) => Promise<BuiltInModuleMount>;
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
    load: () =>
      import('../modules/knowledge/knowledge-workspace/knowledge-workspace').then((m) => ({
        component: m.KnowledgeWorkspace,
      })),
  },
  gate: {
    layout: 'framed',
    load: () =>
      import('../modules/gate/gate-inbox/gate-inbox').then((m) => ({
        component: m.GateInbox,
      })),
  },
  catalog: {
    layout: 'framed',
    load: () =>
      import('../modules/catalog/catalog-page/catalog-page').then((m) => ({
        component: m.CatalogPage,
      })),
  },
  workflows: {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/workflows/workflows-module').then((m) => m.loadWorkflowsModule(parentInjector)),
  },
  statecharts: {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/statecharts/statecharts-module').then((m) => m.loadStatechartsModule(parentInjector)),
  },
  entities: {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/entities/entities-module').then((m) => m.loadEntitiesModule(parentInjector)),
  },
  runs: {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/runs/runs-module').then((m) => m.loadRunsModule(parentInjector)),
  },
  'agent-runs': {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/agent-runs/agent-runs-module').then((m) => m.loadAgentRunsModule(parentInjector)),
  },
  changes: {
    layout: 'fullbleed',
    load: (parentInjector) =>
      import('../modules/changes/changes-module').then((m) => m.loadChangesModule(parentInjector)),
  },
};
