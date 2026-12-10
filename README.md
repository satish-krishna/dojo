# Dojo

Dojo is a gated agent network: AI agents do the work, and named people make the decisions. An agent is a packaged set of skills and tools for one role; the domain knowledge it works with is handed to it as context when it runs; and every workflow passes through gates where automatic evidence checks run and a named person decides before anything leaves the network.

This repository is where the Dojo **system** is built: the shell, the host, the catalog, the gate and the pieces that run agents.

## What does not live here

Domain data stays out of this repository. Context and domain knowledge (standards, policies, rules, templates), the catalog's entries, workflow definitions for a business, audit records and the code of systems Dojo builds all live in their own repositories and stores, owned by the teams they belong to. This repository may hold samples and test fixtures, clearly marked, never a team's real data.

## Quick start (one command from repo root)

The root [package.json](package.json) and [scripts/build.mjs](scripts/build.mjs) automatically install missing npm dependencies in `shell/` and `desktop/` so a fresh clone builds with a single command on Windows, macOS, and Linux. Export a GitHub Personal Access Token with `read:packages` in `SHOKUNIN_NUGET_TOKEN` so both NuGet (`host/NuGet.config`, for `Shokunin.*` and `Kata.*`) and npm (`@satish-krishna/*`) authenticate against GitHub Packages automatically:

```bash
# Build a zero-install portable desktop package (.zip on Windows, .tar.gz on Linux/macOS + .sha256)
npm run build:portable

# Build a white-labelled portable package without sample fixtures
npm run build:portable -- --brand support-example --skip-samples

# Build shell (Angular 22) + host (.NET 10) + Dojo Knowledge Base kit + engineer producer plugin
npm run build

# Bundle just the installable Knowledge Base Producer Plugin for engineers (.zip + .sha256)
npm run build:kb-plugin

# Install/restore all dependencies upfront, or run all test suites
npm run setup
npm test
```

## Read first

- [docs/concept.md](docs/concept.md): the concept. Role, context and gate; cookie cutter agents; gated workflows; the catalog; the runner; who owns what; roadmap.
- [docs/at-a-glance.md](docs/at-a-glance.md): the one-page picture ([PDF](docs/assets/dojo-at-a-glance.pdf)).
- [docs/ui-shell.md](docs/ui-shell.md): the recommended UI shell and module layout.
- [docs/white-labelling.md](docs/white-labelling.md): the white-labelling requirement in full.
- [docs/external-modules.md](docs/external-modules.md): how an external federated module plugs into the shell and what platform pieces are required.
- [docs/knowledge-base.md](docs/knowledge-base.md): the multi-system Knowledge Base module, portable Claude-ready kit format, Skills + MCP workflow, freshness detection, screenshots, and packaging alternatives (including .NET MAUI, Electron, and Tauri).
- [docs/gate.md](docs/gate.md): the Gate inbox, where every proposed save waits for the person to approve, send back or reject it, with its preview, evidence and the evidence the Gate policy asks for, revisions, reopen and retry, audit trail and live updates; plus who may decide on the desktop and how Gate items act as child entities of a waiting parent.
- [docs/agent-runs.md](docs/agent-runs.md): the agent runs module, Kata's run screen hosted as a built-in module over `Kata.Workflows`' streaming runner, with `ask_user` answers and `approve_tool` decisions.
- [docs/changes.md](docs/changes.md): the changes module, Kata's change screen over a repository Knowledge Base source, taking a change from intent to pull request with the hoshin skills.
- [docs/catalog.md](docs/catalog.md): the agent catalog: the entry format (an agent is a list of skills and MCP servers, each server with this agent's tool allowlist), admission through Gate items the person approves, pulls from a trusted upstream catalog repository, and the `/catalog` screens to browse agents, propose changes and follow their history.
- [docs/workflows.md](docs/workflows.md): the dual-mode Shokunin workflow and statechart engine integration, dedicated sidebar modules (`/workflows`, `/statecharts`, `/entities`, `/runs`), durable Shokunin-backed Gate storage, gated definition publishing, and desktop persistence.
- [docs/desktop-and-settings.md](docs/desktop-and-settings.md): the `/settings` runtime configuration screen, zero-install portable desktop packaging, shared `DOJO_STATUS_MESSAGES` / `<app-status-ticker>` service and component, and Coming Soon module frames.
- [knowledge/README.md](knowledge/README.md): portable Knowledge Base schemas, producer/consumer skills, zero-dependency MCP servers, CLI validator/synthesizer, and clearly marked sample fixtures.
- [shell/README.md](shell/README.md): the Angular shell, `@satish-krishna/dojo-shell-contract`, `@satish-krishna/dojo-module-harness`, how a deployment is branded, and how it reaches its backends.
- [host/README.md](host/README.md): the `.NET 10` Dojo host (startup brand/WCAG validator, Keycloak OIDC BFF seam, YARP module proxy, SSE event relay, durable Shokunin-backed Gate/audit API, and embedded/remote workflow engine).
- [desktop/README.md](desktop/README.md): the Tauri v2 desktop wrapper over `shell/` bundled with a self-contained `.NET 10` `Dojo.Host` sidecar, portable packaging script, and native local Claude workspace sync.
- [CONTRIBUTING.md](CONTRIBUTING.md): branch naming, Conventional Commits, local checks, and pull request rules.
- [AGENTS.md](AGENTS.md): repository layout, standing rules (including progressive-disclosure module docs for humans and agents), and verification commands.

## White-labelling is a first-class requirement

Dojo must deploy under a different name, colors, branding, logo and icons through configuration, not code changes. Every brand-specific value is a brand or theme token supplied to a deployment at start-up; the same build serves every brand. "Dojo" and its default look (dark sumi-ink palette, IBM Plex type, a single azure accent, kanji seals per module) are simply the default brand bundle.

Dojo comes in two flavors that are the same system: an **engineering Dojo** that builds systems, and **domain Dojos** that hold one business team's agents and workflows (for example, a customer support Dojo). A flavor differs only by data (modules switched on, catalog, domain knowledge) and by brand. There is no flavor-specific code. See [docs/white-labelling.md](docs/white-labelling.md) for the rules, the shape of a brand bundle and the acceptance test.

## Screenshots

This section highlights the key screens of the same compiled `shell/` bundle across brands and modules; follow each linked module guide for deeper architecture, workflows, contracts, and additional screenshots.

### Default brand — Dojo (Engineering flavor, dark theme)

![Dojo shell rendered with the default dark engineering brand bundle](docs/assets/shell-dojo-dark.png)

### Sample brand — Harbor Support Desk (Domain flavor, light theme, same build)

![Same Dojo shell build rendered with the sample Harbor Support Desk light brand bundle](docs/assets/shell-support-light.png)

### Notifications flyout (`DOJO_EVENT_BUS`)

![Agent catalog with the right-hand notifications flyout open, showing an upstream pull and module events](docs/assets/shell-notifications-flyout.png)

### User activity (`/activity`, in-process OpenTelemetry logger)

![User activity route showing in-session OpenTelemetry log entries with severity and category filters](docs/assets/shell-user-activity.png)

### Gate inbox (`/gate`) — [full specification & walkthrough](docs/gate.md)

![Gate inbox showing a waiting proposal with its preview, evidence, the Approve, Send back and Reject form, and the audit trail](docs/assets/gate-item-markdown-dark.png)

### Agent catalog (`/catalog`) — [full specification & walkthrough](docs/catalog.md)

![Agent catalog list with each agent's status and makeup, and the Upstream card](docs/assets/catalog-list-dark.png)

![An agent waiting on an update, with its skills, MCP servers and history](docs/assets/catalog-agent-change-pending-dark.png)

### Workflows, Statecharts, Entities & Runs (`/workflows`, `/statecharts`, `/entities`, `/runs`) — [full specification & walkthrough](docs/workflows.md)

![Workflow Studio rendered inside the Dojo shell dark brand in Guided Mode with Discovery step picker, live flow preview, and dedicated authoring and runtime sidebar modules](docs/assets/workflows-studio-dojo-dark.png)

### Agent runs (`/agent-runs`) — [full specification & walkthrough](docs/agent-runs.md)

![A Kata run paused on an approve_tool permission check inside the Dojo shell](docs/assets/agent-runs-permission-dojo-dark.png)

### Changes (`/changes`) — [full specification & walkthrough](docs/changes.md)

A repository source of the Knowledge Base opens here: its hoshin changes, their documents and checks, and the runs that take each one from intent through spec, plan, build and review to a pull request.

### Knowledge Base (`/knowledge`) — [full specification & walkthrough](docs/knowledge-base.md)

![Knowledge Base in-app Context Docs & Diagrams reader rendering Markdown and a live Mermaid architecture flowchart](docs/assets/knowledge-context-docs.png)

![Knowledge Base module in the default dark brand showing multiple systems, update-available banner, capabilities, known gaps, and UI screenshots](docs/assets/knowledge-dojo-dark.png)

![Same Knowledge Base module build rendered under the sample Harbor Support Desk light brand](docs/assets/knowledge-support-light.png)

![Knowledge Base cross-system search results and auto-synthesized system integration landscape](docs/assets/knowledge-cross-system.png)

![Knowledge Base freshness check dialog comparing a downloaded workspace-manifest.json against latest approved versions](docs/assets/knowledge-freshness-dialog.png)

### Settings (`/settings`) and Coming Soon frames — [full specification](docs/desktop-and-settings.md)

![Settings route for configuring the sidecar or host URL, Knowledge Base workspace folder, and catalog folder](docs/assets/shell-settings.png)

![Coming Soon view rendered for an upcoming sidebar module with the shared rotating status ticker and quick links](docs/assets/shell-coming-soon.png)

## Stack

- **Backend (`host/`):** `.NET 10` (Dojo host BFF, startup brand validator, YARP reverse proxy, SSE event relay, dual-mode Shokunin workflow/statechart engine, and durable Gate and audit API), with sign-in through Keycloak OIDC.
- **Frontend (`shell/`):** Angular 22, a web-first shell with `@satish-krishna/dojo-shell-contract`, `@satish-krishna/dojo-module-harness`, `@satish-krishna/shokunin-studio`, SpartanNG primitives, signals, and `jig`'s HTTP/IPC contract layer.
- **Desktop (`desktop/`):** Tauri v2 native wrapper with embedded Angular build, self-contained `.NET 10` sidecar (including embedded SQLite Shokunin store), `/settings` runtime configuration, and zero-install portable packaging (`npm run build:portable`).
- **Runner:** Kata (`kata` binary) starts each headless agent run; the agent runs module hosts Kata's run screen over `Kata.Workflows`' streaming runner ([docs/agent-runs.md](docs/agent-runs.md)).

## Status

- **Built (`shell/`):** the white-labelled Angular console frame, open kebab-case module IDs and `schemaVersion: 2` remote descriptors, `@satish-krishna/dojo-shell-contract` (`DOJO_AUTH`, `DOJO_NAV`, `DOJO_BRAND`, `DOJO_EVENT_BUS`, `DOJO_GATED_SAVE`, `createDojoLogger`), the topbar notifications flyout, the in-process OpenTelemetry logger (`@opentelemetry/sdk-logs`, `ACTIVITY_LOG_STORE`, `DOJO_OTEL_LOG_PROCESSORS`) and `/activity` User activity route, the `/settings` sidecar, workflow engine, and Knowledge Base configuration screen, `DOJO_NAV` sub-breadcrumbs and command bar, `RemoteModuleLoaderService`, `ShellEventRelayService`, `@satish-krishna/dojo-module-harness`, `jig`'s HTTP/IPC transport layer, the multi-system **Knowledge Base** module (`knowledge`), the **Gate inbox** (`gate`), the **Agent catalog** (`catalog`: list, agent page, proposals, upstream pulls, history), **Agent runs** (`agent-runs`: Kata's run screen from `@satish-krishna/kata-runner`, branded through its theme tokens, with the run preview and the `kata` binary from `Kata.Workflows`), and the four lazy **Shokunin Studio** sidebar modules (`workflows`, `statecharts`, `entities`, `runs`) with `DOJO_GATED_SAVE` definition publishing.
- **Built (`host/`):** the `.NET 10` Dojo host with fail-fast startup brand and WCAG AA contrast validation, Keycloak OIDC BFF `/api/auth/me`, dynamic YARP reverse proxy (`/api/modules/{id}/*`), SSE realtime event relay (`/api/events`), dual-mode Shokunin workflow/statechart engine (`Embedded` Sqlite/FileSystem/Postgres/Mongo or `Remote` YARP proxy) with `IEntityTransitionObserver` SSE bridge and `/api/workflows/drafts` gated authoring, durable Shokunin-backed Gate and audit API (statechart lifecycle with send back, reject, reopen and effect retry; evidence, revisions and a Gate policy; Gate items as child entities) with person-only decisions (per-launch desktop secret, or OIDC) and HMAC-SHA256 signed effect callbacks, the agent catalog API (`/api/catalog/*`: admission through Gate children, trusted upstream pulls with per-agent pull history), the agent runs API (`/api/modules/agent-runs/*`: start, validate, a replaying event stream, answer, decide, say and cancel, person-only steering), and the multi-system Knowledge Base API (`/api/modules/knowledge/*`).
- **Built (`knowledge/` & `desktop/`):** portable Knowledge Base schemas, engineer extractor and consumer Claude skills, zero-dependency publisher and reader MCP servers, deterministic validator/differ/synthesizer CLI, offline HTML viewer, clearly marked fictional sample fixtures, and the Tauri v2 desktop wrapper (`desktop/`) bundled with a self-contained `.NET 10` sidecar, embedded workflow engine storage, live runtime settings, and zero-install portable packaging (`desktop/scripts/package-portable.mjs`).
- **Next:** the Code module (still a Coming soon frame), and wiring `@angular-architects/native-federation` host/remote builds for an end-to-end external module.

## Conventions

- Markdown has no hard wraps: each paragraph is one line.
- Diagrams are Mermaid.
- Every change goes on a `<type>/<kebab-case>` branch and through a pull request with Conventional Commits (`CONTRIBUTING.md`), enforced in CI.

## License

Dojo is licensed under the [MIT License](LICENSE).
