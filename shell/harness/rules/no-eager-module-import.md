# no-eager-module-import

> Plane: lazy modules. Plugin: `lazy` (`harness/gate/lazy-module-index.mjs`). messageId: `eagerModuleImport`. Counterpart on the built output: `scripts/check-bundles.mjs`, which fails when `src/app/modules/` reaches the initial bundle.

## What it forbids

A static `import` or re-`export` whose relative specifier resolves into `src/app/modules/<id>/`, written in any TypeScript file under `src/app/` that is not itself inside `src/app/modules/<id>/`. That covers the shell importing a module and one module importing another. A type-only import (`import type`, or every specifier marked `type`) and a dynamic `import()` are allowed.

## Why

Every module is loaded lazily; it is a strict requirement of the shell, not a preference. A deployment switches modules on as data (`modules.json`), so a module's code must cost nothing to a deployment that does not show it and must not slow the first paint of one that does. A single static import of a module component, model or sample fixture pulls that file, and everything it imports, into whichever chunk imported it, which is how module code ends up in the initial bundle without anyone choosing it. Angular's `@defer` can keep a statically imported component lazy, but only while every use of it stays inside a defer block; the rule does not rely on that and asks for the plain dynamic import instead. Modules are also sealed from each other: code two modules need lives in `src/app/shared/`.

## Accepted form

    // src/app/module-page/built-in-modules.ts
    export const BUILT_IN_MODULES = {
      gate: { layout: 'framed', load: () => import('../modules/gate/gate-inbox/gate-inbox').then((m) => m.GateInbox) },
    };

    // src/app/contracts/operations.ts
    import type { GateItem } from '../modules/gate/gate.models';

## Agent guidance

Module code lives under `src/app/modules/<id>/` and loads lazily, always. Outside a module's own folder, reach it only through a dynamic `import()` (register it in `BUILT_IN_MODULES`), through the remote loader, or with `import type` for its types. Code two modules share goes in `src/app/shared/`, never in one module that the other imports.

    Good: load: () => import('../modules/gate/gate-inbox/gate-inbox').then((m) => m.GateInbox)
    Bad:  import { GateInbox } from '../modules/gate/gate-inbox/gate-inbox';  // in module-page.ts

## Known blind spots

- Only relative specifiers are resolved. A path alias pointing into `src/app/modules/` would not be seen; the shell defines none, and `check:bundles` would still catch module code in the initial bundle.
- A module is a folder under `src/app/modules/`. Module code written somewhere else is not a module to this rule.
- A static import inside a module's own folder is never flagged, so a module can still make its own chunk heavier; the per-chunk budgets in `check:bundles` cover that.
