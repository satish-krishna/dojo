# Dojo

This repository builds the Dojo system: a gated agent network. Read `README.md`, `CONTRIBUTING.md`, and the document under `docs/` for the area you are changing.

## Layout

- Root `package.json` and `scripts/build.mjs` provide zero-dependency one-command orchestration (`npm run setup`, `npm run build`, `npm run build:portable`, `npm run build:desktop`, `npm test`) that automatically install missing `shell/` and `desktop/` npm dependencies without npm workspaces (keeping component lockfiles independent).
- `shell/` is the Angular 22 shell, built from the angular-jig template. It hosts the white-labelled console frame, `@satish-krishna/dojo-shell-contract` (`libs/shell-contract/`), `@satish-krishna/dojo-module-harness` (`libs/module-harness/`), the in-app event bus and notifications flyout, and `jig`'s HTTP/IPC transport layer. Its own `shell/AGENTS.md` and `shell/README.md` govern work inside it, and its npm commands run from `shell/`.
- `host/` is the `.NET 10` Dojo host (`Dojo.Host` and `Dojo.Host.Tests`): startup brand and module validator (with WCAG AA contrast math), unified `Host:DataPath` storage (`workflows/shokunin.db`, `catalog/`, `context/`, `repos/`), Keycloak OIDC BFF seam (`/api/auth/me`), dynamic YARP reverse proxy (`/api/modules/{id}/*`), SSE realtime event relay (`/api/events`), the durable Gate and audit API (`/api/gate/submissions`), the embedded or remote Shokunin workflow engine, the agent catalog API (`/api/catalog/*`), the Hoshin SDLC changes API (`/api/modules/changes/repos/*`), the internal Kata execution backend (`/api/modules/agent-runs/*`, driving the `kata` binary), and the Knowledge Base API. Its `dotnet` commands run from `host/`.
- `knowledge/` holds the portable Knowledge Base kit standard: JSON schemas (`schemas/`), engineer extractor and consumer Claude skills (`skills/`), zero-dependency publisher and reader MCP servers plus deterministic validator/synthesizer (`mcp/`), and clearly marked fictional sample fixtures (`samples/`).
- `desktop/` holds the Tauri v2 desktop wrapper (`src-tauri/`) over `shell/` with a self-contained `.NET 10` `Dojo.Host` sidecar (`scripts/prepare-sidecar.mjs`), forwarding all `jig` `COMMANDS` over loopback HTTP and adding native local Claude workspace folder sync.
- `e2e/` holds the full-stack Playwright end-to-end test suite (`@playwright/test`), brand-aware `DojoApp` Page Objects (`pages/`), isolated `Dojo.Host` and `fake-kata-e2e.mjs` fixtures (`fixtures/`), and `scripts/capture-docs.ts` (`npm run test:e2e`, `npm run capture:docs`).
- `docs/` holds the concept, UI shell, white-labelling, external module, Knowledge Base, Gate, agent catalog, agent runs, workflows, desktop/settings, and E2E testing specifications (plus captured screenshots under `docs/assets/`).
- `.github/` holds CI workflows (`ci.yml`, `desktop.yml`, `pr-conventions.yml`) and the Conventional Commits / branch naming checker (`.github/scripts/check-conventions.mjs`).

## Rules

- No domain data in this repository: no context, domain knowledge, real catalog entries, business workflow definitions, or audit records. Samples and fixtures must be clearly marked as such (for example `shell/deployments/support-example/` and `knowledge/samples/`).
- White-labelling is a first-class requirement: never write a product name, color, font, logo, seal, or icon choice into code, templates, stylesheets, API responses, or outbound messages. Read them from brand tokens (`docs/white-labelling.md`, `shell/src/app/brand/brand.schema.ts`).
- Modules always load lazily (strict). Built-in module code lives in `shell/src/app/modules/<id>/` and is reached only through a dynamic `import()` in `shell/src/app/module-page/built-in-modules.ts`; an external module comes through the remote loader. A static import of module code from outside its folder, including one module importing another, fails `npm run lint` (`lazy/no-eager-module-import`), and module code in the initial bundle fails `npm run check:bundles`. Code two modules share goes in `shell/src/app/shared/`.
- No flavor-specific code paths. Engineering and domain flavors differ by data (`modules.json`, catalog, domain knowledge) and brand (`brand.json`) only.
- Module documentation and progressive disclosure (standing rule): every new module or major shell capability must add its own dedicated specification under `docs/<module>.md` with captured UI screenshots under `docs/assets/`, and link it from the root `README.md` using progressive disclosure (concise overview and representative screenshot in `README.md`; detailed architecture, contracts, workflows, and full screenshot walkthroughs inside `docs/<module>.md`).
- Use module documentation as agent context: before modifying, extending, or debugging any module or shell feature, read `README.md` for the top-level index and load the matching `docs/<module>.md` document as progressive context on demand so decisions stay aligned with the documented design and contracts.
- Stack: `.NET 10` backend (`host/`), Angular 22 frontend (`shell/`), Tauri v2 desktop wrapper (`desktop/`).
- Markdown has no hard wraps: one line per paragraph. Diagrams are Mermaid, never ASCII art.
- Every change goes on a `<type>/<kebab-case>` branch and through a pull request with Conventional Commits (`CONTRIBUTING.md`); never push directly to `main`.

## Verification

- Root (repo root): `npm run build`, `npm test`, `npm run test:e2e`, `npm run capture:docs`, `npm run build:portable`, `npm run smoke:desktop`.
- Shell (`cd shell`): `npm run lint`, `npm test -- --watch=false`, `npm run check:brand`, `npm run check:responsive`, `npm run check:contrast`, `npm run check:wiring`, `npm run typecheck:harness`, `npm run test:harness`, `npm run test:schematics`, `npm run check:packages`, `npm run build`, `npm run check:bundles`, `npm run check:csp`, `npm run check:boot`, `npm run check:interaction`.
- Host (`cd host`): `dotnet test Dojo.Host.slnx`.
- Desktop (`cd desktop`): `npm run test:rust`, `npm run build`, `npm run smoke:desktop`.
- E2E (`cd e2e`): `npm run typecheck`, `npm test`, `npm run capture:docs`.
- Knowledge Base kit tooling (repo root): `node --test knowledge/mcp/kit-engine.test.mjs knowledge/mcp/context-folder.test.mjs`.
- Conventions (repo root): `node --test .github/scripts/check-conventions.test.mjs`.
