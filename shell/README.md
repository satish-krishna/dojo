# Dojo shell

The Angular console every Dojo module loads into: a top bar, a collapsible side menu, breadcrumbs and a frame per module. It is built from the angular-jig template, so it keeps that template's house rules and gates, and it talks to its backends through jig's contract layer, so the same build runs in a browser over HTTP or inside a desktop wrapper over IPC.

Nothing about a brand is compiled in. The shell reads the deployment's brand bundle and module list at start-up, validates both, and applies them; one build serves every brand. See [../docs/white-labelling.md](../docs/white-labelling.md) for the requirement and [../docs/ui-shell.md](../docs/ui-shell.md) for where the shell is going.

## Running it

```bash
npm ci
npm start                                   # http://localhost:4200, the default brand
# http://localhost:4200/?deployment=support-example   the sample support brand, same build
```

## How a deployment is branded

A deployment is a folder holding two files and the assets they name:

- `brand.json`: the product's name, short name and tagline; the mark and favicon; the fonts (and an optional stylesheet that loads them); the radius; every color token for both the light and dark themes; the default theme; a label, description and icon for each module; the labels of the side menu's two groups (daily work, and setup that changes rarely); and the deployment's own words for a gate, a run, an approver and its flavor. An icon is `seal:<one character>` or `icon:<name>` from the shell's icon set (`src/app/brand/shell-icons.ts`).
- `modules.json`: which modules the side menu shows, in which group and in what order, and (in `schemaVersion: 2`) an optional `remotes` map naming the federated remote entry for external modules. Home comes first. Module identifiers are open kebab-case slugs rather than a closed enum, and every enabled module must have a matching entry in `brand.json`. This is data, not brand. Both sample bundles put the modules used every day (Home, Gate, Runs, and Code or Requests) in the first group and the ones set up once (Workflows, Agent catalog, Knowledge base) in the second.

The schema for both files is `src/app/brand/brand.schema.ts`; it is the one definition the shell and the build check share.

The build copies `deployments/dojo` (the default brand) to `deployment/`, which is the folder the shell reads. A real deployment replaces that folder, for example by mounting its own bundle there, without rebuilding. Every folder under `deployments/` is also served, so `?deployment=<name>` previews one. `deployments/support-example` is a sample, not a real deployment.

A bundle the shell cannot use (a missing file, a bad color, an icon outside the set, or an enabled module missing from `brand.json`) never produces a half-branded page: the shell shows which file is wrong and every problem in it.

## Shell contract for external modules

The shell provides the five capabilities defined in [../docs/external-modules.md](../docs/external-modules.md) through `@satish-krishna/dojo-shell-contract` (`libs/shell-contract/`), registered at root by `provideShellContract()` (`src/app/shell-contract/`): `DOJO_AUTH` (BFF session hydration via `auth.me`), `DOJO_NAV` (sub-breadcrumbs, per-page command bar, typed intents), `DOJO_BRAND`, `DOJO_EVENT_BUS` (scoped pub/sub backed by the topbar notifications flyout, `ShellEventRelayService` SSE bridge, and `createDojoLogger()` OpenTelemetry session logging on `log.record`), and `DOJO_GATED_SAVE`. `src/app/activity/` runs an in-process OpenTelemetry `LoggerProvider` (`OtelActivityLoggerService`) exporting into the abstracted in-session `ACTIVITY_LOG_STORE` (visible at `/activity`, extensible with future OTLP sinks via `DOJO_OTEL_LOG_PROCESSORS`). `libs/module-harness/` (`@satish-krishna/dojo-module-harness`) provides a local mock shell for developing and dual-brand testing external modules in isolation, and `src/app/federation/remote-module-loader.service.ts` validates remote manifests and contract semver ranges while isolating load failures per module.

## How it reaches its backends

The shell carries jig's contract layer over unchanged in shape:

```mermaid
flowchart LR
    VM[ViewModels and services] --> OPS[Operations facade<br/>DeploymentOperations / AuthOperations / GateOperations]
    OPS --> PORT[Transport port]
    PORT --> NORM[NormalizingTransport<br/>one AppError]
    NORM -->|browser| HTTP[HttpTransport<br/>ROUTES]
    NORM -->|desktop wrapper| IPC[IpcTransport<br/>COMMANDS]
```

- `src/app/contracts/operations.ts` is the operation registry and `src/app/contracts/registry.ts` maps each operation to an HTTP route and a Tauri command. The mapped types make an operation that lacks either one a build error.
- `src/app/transport/` holds the port, both wires, the normalizer that folds every failure into one `AppError`, and `provideTransport`, the one place that asks whether the app runs under Tauri.
- `src/app/operations/` holds the facades a service or ViewModel injects. They speak operations, never URLs or command names.

Current operations read the deployment's `brand.json` and `modules.json` (`deployment.brand`, `deployment.modules`), read authenticated session identity (`auth.me`), submit gated saves (`gate.submit`), list, read, decide and retry Gate items for the Gate inbox (`gate.list`, `gate.get`, `gate.decide`, `gate.retryEffect`, see [../docs/gate.md](../docs/gate.md)), read, propose and pull the agent catalog (`catalog.*`, see [../docs/catalog.md](../docs/catalog.md)), clone and work Hoshin SDLC repositories (`repoChanges.*`, see [../docs/changes.md](../docs/changes.md)), and execute and steer Hoshin runs (`agentRuns.*`, see [../docs/agent-runs.md](../docs/agent-runs.md)). Over HTTP they map to static deployment files, `GET api/auth/me`, and `api/gate/submissions`, `api/catalog`, `api/modules/changes/repos`, and `api/modules/agent-runs` routes relative to the base href; over IPC they map to `deployment_brand`, `deployment_modules`, `auth_me`, `gate_*`, `catalog_*`, `repo_changes_*`, and `agent_runs_*` commands, which the desktop wrapper forwards to its sidecar host. A module adds its own operations the same way.

## Checks

Everything from the template, plus `check:brand`:

```bash
npm run lint              # every house rule (eslint plugins, the app-css gate, stylelint)
npm test -- --watch=false # unit tests
npm run check:brand       # every bundle under deployments/: schema, assets, cross-file coverage, WCAG AA in both themes
npm run check:responsive  # 375 / 768 / 1280
npm run check:contrast    # WCAG AA over the unbranded fallback in src/styles.css
npm run check:wiring
npm run typecheck:harness
npm run test:harness      # the rules' own tests
npm run test:schematics
npm run build             # production build enforcing Angular bundle budgets (initial, styles, allScript, anyComponentStyle)
npm run check:bundles     # verifies lazy chunks stay within budget and no feature routes, @angular/forms, or @opentelemetry/* leak into initial chunks
npm run check:boot        # every route renders, both bundles included
npm run check:interaction
```

`check:brand` renders each bundle to the exact stylesheet the shell injects and runs the template's contrast check over it, so a brand is held to the same floors as the shell's own tokens. Every route in `src/app/app.routes.ts` (`home`, `activity`, `:module`) and the OpenTelemetry runtime (`otel-runtime`) are lazy-loaded; `app.routes.spec.ts` and `check:bundles` enforce this in CI alongside the `angular.json` budgets (`660 kB` warn / `750 kB` error initial, `110 kB` / `130 kB` styles, `780 kB` / `900 kB` allScript, `2 kB` / `4 kB` component CSS, `120 kB` / `150 kB` per lazy chunk).

## Working with coding agents

The template's edit-time gates live in `shell/.claude/`. CI runs the same house rules on every pull request either way. `AGENTS.md` and `harness/rules/` explain the house rules.
