# End-to-end testing (Playwright & Dojo Pages)

The `e2e/` package holds Dojo's full-stack Playwright end-to-end test suite and documentation screenshot generator. Every spec drives the real compiled Angular 22 shell (`shell/dist/shell/browser`) served by an isolated `.NET 10` `Dojo.Host` process on an ephemeral loopback port against a fresh temporary `<dataDir>` (`workflows/shokunin.db`, `catalog/`, `context/`, and `repos/`), with a deterministic Kata 4.9.0 CLI double (`e2e/fixtures/fake-kata-e2e.mjs`) for Hoshin SDLC runs and optional Jira ticket workflows.

## Architecture

```mermaid
flowchart LR
  spec["Playwright Spec (e2e/tests/*.spec.ts)"] --> app["DojoApp Fixture (e2e/pages/dojo-app.ts)"]
  app --> pages["Brand-aware Page Objects & ShellChrome (brand.json)"]
  pages --> chromium["Chromium (Playwright)"]
  chromium -- "HTTP + SSE" --> host["Isolated Dojo.Host (ephemeral loopback port)"]
  host --> data["Temp <dataDir> (workflows/shokunin.db, catalog/, context/, repos/)"]
  host --> kata["fake-kata-e2e.mjs (deterministic Kata 4.9.0 double)"]
  seeder["WorkspaceSeeder (e2e/fixtures/seeder.ts)"] -. "seeds fictional git repos, agents, KB repos" .-> data
```

## Dojo Pages abstraction

Specs never embed raw CSS selectors or hardcoded brand copy. Instead, Playwright's custom fixture (`e2e/fixtures/dojo.fixture.ts`) injects `{ dojo, host, seeder }` into every test:

- **Brand-aware labels (`e2e/pages/brand.ts`):** `DojoBrand.load(deployment)` reads `shell/deployments/<name>/brand.json` and `modules.json` directly so the same Page Objects drive both the default dark `dojo` bundle and the light `support-example` bundle (where Gate is called "Reviews", Agent catalog is "Assistants", and Changes/Code are disabled).
- **Root facade (`e2e/pages/dojo-app.ts`):** `DojoApp` exposes persistent shell chrome (`chrome`, `nav`, `notifications`) plus typed Page Objects (`home`, `settings`, `activity`, `gate`, `catalog`, `knowledge`, `changes`, `workflows`, `statecharts`, `entities`, `runs`). Cross-module flows return the destination Page Object (for example `const gate = await dojo.catalog.openInGate()`).
- **Chrome & scroll invariants (`e2e/pages/components/shell-chrome.component.ts`):** `dojo.chrome.expectFixedChromeScroll()` verifies that the outer document never scrolls (`docScrollHeight === innerHeight`), the left sidebar and 64px topbar stay pinned at `top: 0`, and `.app__content` scrolls independently in the remaining viewport height.
- **Automatic runtime guardrails (`e2e/fixtures/dojo.fixture.ts`):** Every test automatically fails on uncaught `pageerror`, unexpected `console.error`, or unexpected HTTP `5xx` responses, and attaches the host process logs (`dojo-host.log`) to the Playwright report whenever a test fails.

## User journeys covered

- `e2e/tests/01-shell-and-branding.spec.ts`: default dark engineering brand vs Harbor Support Desk light brand, module visibility, fixed chrome scroll invariant, theme toggle persistence, and mobile drawer navigation.
- `e2e/tests/02-settings-and-data-paths.spec.ts`: unified `Data folder` input, derived `catalog/`, `context/`, `repos/`, and `workflows/` runtime paths, fixed chrome while scrolling `/settings`, assistant presets, URL validation, and reset to defaults.
- `e2e/tests/03-catalog-and-gate-lifecycle.spec.ts`: end-to-end **Catalog -> Gate -> Disk** agent admission and retirement (`<dataDir>/catalog/<id>/agent.json` moving intact to `retired/<id>/agent.json`), Gate decline-without-comment validation, and local folder Upstream check and pull.
- `e2e/tests/04-knowledge-base.spec.ts`: Markdown and live Mermaid SVG rendering, Focus mode toggle, cross-system search, and registering a Git repository KB source cloned directly into `<dataDir>/context/<source-id>/`.
- `e2e/tests/05-changes-hoshin-sdlc.spec.ts`: cloning a user-supplied Git URL into `<dataDir>/repos/<repoId>/`, credential-in-URL and duplicate-folder validation, opening `KataChangesScreen` backed by `fake-kata-e2e.mjs`, accepting intent, running a live `ask_user` Hoshin skill run over SSE, pre-build change deletion, and Kata 4.9.0 optional Jira integration (hidden when off, Jira settings dialog persisting `<dataDir>/repos/jira-settings.json` without tokens, `whoami` test, ticket chip + manual Move ticket, and New change ticket lookup).
- `e2e/tests/06-workflows-gated-save.spec.ts`: verifying `<dataDir>/workflows/shokunin.db`, triggering a gated Workflow Studio publish through `/gate`, approving it, and confirming all four Shokunin Studio modules (`/workflows`, `/statecharts`, `/entities`, `/runs`) mount cleanly.
- `e2e/tests/07-activity-and-notifications.spec.ts`: live SSE notifications in the right-hand flyout (`Mark all read`, `Clear`) and in-session OpenTelemetry log filtering, search, attribute expansion, and clear on `/activity`.

## Running locally and in CI

```bash
# Build shell + host (if needed), typecheck e2e/, and run all Playwright E2E specs
npm run test:e2e

# Reuse existing shell/ and host/ builds for fast iteration (or pass Playwright flags)
npm run test:e2e -- --skip-build
npm run test:e2e -- --skip-build --headed tests/03-catalog-and-gate-lifecycle.spec.ts

# Refresh documentation screenshots under docs/assets/ using the exact same DojoApp Page Objects
npm run capture:docs -- --skip-build
```

In GitHub Actions (`.github/workflows/ci.yml`), the `e2e` job runs automatically on every pull request and uploads Playwright's HTML report, traces, screenshots, and host logs when a run fails.
