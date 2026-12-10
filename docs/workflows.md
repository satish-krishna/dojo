# Workflow Engine, Statecharts, Entities, and Runs (Shokunin Integration)

Status: implemented across `host/` (`.NET 10`), `shell/` (Angular 22), and `desktop/` (Tauri v2). Dojo integrates [Shokunin](https://github.com/satish-krishna/shokunin) (`v0.6.0`, MIT) as its domain-agnostic, schema-driven workflow and durable statechart engine in **dual mode** (embedded in-process inside `Dojo.Host` by default, or proxied to a remote Shokunin cluster), backs Dojo's `GateService` with a durable `dojo-gate-submission` platform statechart, routes definition publishing and deprecation through `DOJO_GATED_SAVE`, and maps Shokunin Studio's four bare-bones screens 1:1 to white-labelled Dojo sidebar modules.

## Progressive summary

- **Sidebar modules (`modules.json` + `brand.json`):** Runtime operations live under the `daily` group as **Entities** (`/entities`) and **Runs** (`/runs`), while authoring screens live under the `setup` group as **Workflows** (`/workflows`) and **Statecharts** (`/statecharts`). Every label, description, and seal/icon comes strictly from the active brand bundle (for example **Workflows / Statecharts / Entities / Runs** in `dojo` vs. **Playbooks / Lifecycles / Records / Jobs** in `support-example`).
- **Guided & visual authoring (`@satish-krishna/shokunin-studio` `v0.6.0`):** `/statecharts` and `/workflows` open in **Guided Mode** by default (5-step Statechart Lifecycle wizard with live schema-driven **Dry-Run** simulator; 4-step Workflow wizard with Discovery step picker and plain-English retry/failure policies), keep unpublished **Local Drafts** in browser storage until submitted through the Gate, and switch losslessly between Guided, Visual Canvas, Split, Raw Monaco JSON, and Diff views. `/entities` renders schema-driven creation and command forms, and `dojo-shokunin-host.ts` wires Dojo's reactive `isDark` brand signal straight into `provideShokuninStudio(...)`.
- **Strict lazy loading:** All four modules mount via `BUILT_IN_MODULES` (`shell/src/app/module-page/built-in-modules.ts`) and `SHOKUNIN_STUDIO_CHILD_ROUTES` inside a shared lazy `EnvironmentInjector` (`shell/src/app/shared/shokunin/dojo-shokunin-host.ts`). Zero bytes of `@satish-krishna/shokunin-studio`, `@satish-krishna/shokunin-client`, `@foblex/flow`, or `monaco-editor` enter the initial bundle, and Studio's CSS bundle (`shokunin-studio.css`) loads lazily on first screen open.
- **Dual-mode backend (`Host:Shokunin`):** Defaults to **Embedded** mode (`Shokunin.Hosting.AspNetCore` with single-file `Sqlite` persistence, `HttpCallStep` registered as `http-call`, and Kata's `kata-validate` and `kata-launch` steps from `Kata.Workflows`) under `/api/modules/workflows/v1/*`, keeping local development and zero-install Tauri desktop portable builds completely self-contained with ACID durability. Deployments can switch `Host:Shokunin:Persistence` to `FileSystem`, `Postgres`, or `Mongo`, or set `Host:Shokunin:Mode` to `Remote` with `RemoteUrl` so `Dojo.Host` proxies `/api/modules/workflows/*` through YARP.
- **Platform statecharts:** the host registers its own definitions at start-up, `dojo-gate-submission` (the Gate lifecycle, [gate.md](gate.md)) and `dojo-catalog-entry` (agent catalog admission, [catalog.md](catalog.md)). The `dojo-` prefix is reserved: `PlatformEntityGuard` refuses, whoever calls, to create or command such entities or publish such definitions through the engine's own API, so they change only through the Gate and catalog APIs.
- **Durable Gate & SSE relay:** In embedded mode, `GateService` persists every proposal as a durable `dojo-gate-submission` statechart entity (`ShokuninGateStore`) so waiting proposals, idempotency keys, and audit trails survive host and desktop sidecar restarts. `ShokuninEventRelayObserver` implements `IEntityTransitionObserver` to stream non-internal entity creations (`entity.created`) and state transitions (`run.status.changed`) onto `EventRelayHub` (`/api/events` SSE) and `DOJO_EVENT_BUS`.
- **Gated definition publishing (`DOJO_GATED_SAVE`):** Authoring changes in `/workflows` and `/statecharts` never mutate Shokunin's live catalog directly. `DojoGatedStudioBackend` stages a content-hashed draft at `POST /api/workflows/drafts` (validated against Shokunin's real loader) and submits a Gate proposal through `DOJO_GATED_SAVE`. Only after a named human approves in `/gate` does `WorkflowDraftService` apply the approved publish or deprecation and broadcast `workflows.definition.updated` over SSE.

## Architecture

```mermaid
flowchart LR
    subgraph Shell["Dojo Shell (Angular 22, strict lazy modules)"]
        subgraph Runtime["Daily / Runtime"]
            GATEUI["/gate"]
            ENT["/entities"]
            RUNS["/runs"]
        end
        subgraph Authoring["Setup / Authoring"]
            WF["/workflows"]
            SC["/statecharts"]
        end
        ADAPTER["DojoGatedStudioBackend<br/>(HttpStudioBackend + DOJO_GATED_SAVE)"]
        WF & SC & ENT & RUNS --> ADAPTER
    end

    subgraph Host["Dojo.Host (.NET 10 BFF & Desktop Sidecar)"]
        AUTH["DojoShokuninCurrentUser<br/>(OIDC / Local -> Shokunin Scopes)"]
        SHOK["Embedded Shokunin Engine<br/>/api/modules/workflows/v1/*<br/>(Sqlite | FileSystem | Postgres | Mongo)"]
        YARP["YARP Reverse Proxy<br/>(Mode = Remote)"]
        GATE["GateService + ShokuninGateStore<br/>(dojo-gate-submission statechart)"]
        OBS["ShokuninEventRelayObserver<br/>(IEntityTransitionObserver -> SSE)"]
        DRAFTS["WorkflowDraftService<br/>(/api/workflows/drafts + Gate effect)"]
    end

    ADAPTER -- "Reads & commands" --> SHOK
    ADAPTER -. "Remote mode" .-> YARP
    ADAPTER -- "Stage draft + submit" --> DRAFTS & GATE
    GATEUI -- "Human approve / decline" --> GATE
    GATE -- "Post-approval effect" --> DRAFTS --> SHOK
    SHOK --> OBS -- "/api/events SSE" --> Shell
```

## Gated authoring sequence

```mermaid
sequenceDiagram
    actor Author
    participant Studio as Workflows / Statecharts UI
    participant Backend as DojoGatedStudioBackend
    participant Host as Dojo.Host (/api/workflows/drafts)
    participant Gate as GateService (ShokuninGateStore)
    actor Approver as Named Approver
    participant Engine as Shokunin Catalog

    Author->>Studio: Edit definition & click Publish
    Studio->>Backend: publishDefinition(id, kind, text)
    Backend->>Host: POST /api/workflows/drafts
    Host->>Host: Validate JSON with Shokunin loader & hash draft
    Host-->>Backend: 201 Created { draftRef, draftHash, preview }
    Backend->>Gate: DOJO_GATED_SAVE.submit(proposal)
    Gate->>Engine: Create durable dojo-gate-submission entity
    Gate-->>Studio: SSE gate.submission.created (Notifications flyout)
    Approver->>Gate: Approve in /gate/<id> (human-only)
    Gate->>Engine: Transition dojo-gate-submission -> applying
    Engine->>Host: Effect activity (draftRef + draftHash), retried, then applied
    Host->>Engine: DefinitionPublisher.Publish(...)
    Host-->>Studio: SSE workflows.definition.updated -> refresh discovery
```

## Configuration (`Host:Shokunin` and `/settings`)

`Dojo.Host` reads workflow engine settings from `Host:Shokunin` (`host/Dojo.Host/Options/HostOptions.cs`):

| Setting | Default | Description |
| --- | --- | --- |
| `Host:Shokunin:Mode` | `Embedded` | `Embedded` hosts Shokunin in-process under `/api/modules/workflows/v1/*`; `Remote` proxies `/api/modules/workflows/*` through YARP to `RemoteUrl`. |
| `Host:Shokunin:Persistence` | `Sqlite` | Embedded store provider: `Sqlite` (zero-container single-file ACID database for local/desktop, default), `FileSystem`, `Postgres`, or `Mongo`. |
| `Host:Shokunin:DataPath` | `<Host:DataPath>/workflows` or `<LocalAppData>/Dojo/workflows` | Writable directory storing `shokunin.db` for `Sqlite` persistence or store folders for `FileSystem` persistence (derived automatically from the user-chosen `Host:DataPath` / Data folder unless explicitly overridden). |
| `Host:Shokunin:ConnectionString` | `""` | Connection string required when `Persistence` is `Postgres` or `Mongo`, and optionally overrides `DataPath` when `Persistence` is `Sqlite`. |
| `Host:Shokunin:DatabaseName` | `dojo_shokunin` | Database name used when `Persistence` is `Mongo`. |
| `Host:Shokunin:RemoteUrl` | `""` | Upstream Shokunin base URL proxied in `Remote` mode. |
| `Host:Shokunin:RemoteBearerToken` | `""` | Optional server-side bearer token attached by YARP and `WorkflowDraftService` in `Remote` mode (never exposed to browser JS). |
| `Host:Shokunin:AllowLocalLoopbackAuth` | `true` | When OIDC (`Host:Auth:Authority`) is unset, local callers reach the engine: the person at the desktop (desktop secret, see [gate.md](gate.md)) with every scope, any other local caller as `agent:local` with read scopes only. Entity types and definition ids starting with `dojo-` are refused on the engine's route for everyone. |

In desktop mode (`desktop/src-tauri/src/sidecar.rs`), `/settings` exposes white-labelled **Data folder** (from which `<data>/workflows/shokunin.db` is derived), **Workflow engine mode**, and **Remote workflow engine URL** fields. Saving restarts the bundled local sidecar with `Host__DataPath`, `Host__Shokunin__Mode`, `Host__Shokunin__Persistence=Sqlite`, and `Host__Shokunin__RemoteUrl`.

## Package feeds (GitHub Packages)

Shokunin (`v0.6.0` NuGet hosting packages; `@satish-krishna/shokunin-studio` / `@satish-krishna/shokunin-client` npm packages) is published under the MIT license to GitHub Packages:

- **NuGet (`host/NuGet.config`):** `Shokunin.*` and `Kata.*` resolve from `https://nuget.pkg.github.com/satish-krishna/index.json` using `%SHOKUNIN_NUGET_TOKEN%`; all other packages resolve from `nuget.org`.
- **npm (`shell/.npmrc`):** `@satish-krishna/*` resolves from `https://npm.pkg.github.com`.
- **Authentication:** GitHub Packages requires a token with `read:packages` even for public packages. Locally, export `SHOKUNIN_NUGET_TOKEN` (used directly by `host/NuGet.config` and automatically wired into `npm` and `dotnet` by `scripts/build.mjs`). In GitHub Actions (`.github/workflows/ci.yml` and `.github/workflows/desktop.yml`), the built-in `GITHUB_TOKEN` with `packages: read` authenticates automatically (with optional `SHOKUNIN_PACKAGES_TOKEN` override).

## Screenshots

### Workflow Studio (`/workflows`, default dark Dojo brand)

![Workflow Studio rendered inside the Dojo shell dark brand in Guided Mode with Discovery step picker, live flow preview, and sidebar modules](assets/workflows-studio-dojo-dark.png)

### Statechart Studio (`/statecharts`, default dark Dojo brand)

![Statechart Studio rendered inside the Dojo shell dark brand in Guided Mode with live preview and Dry-Run simulator](assets/statecharts-studio-dojo-dark.png)

### Entity Inspector (`/entities`, default dark Dojo brand)

![Entity Inspector rendered inside the Dojo shell dark brand showing durable statechart entities](assets/entities-inspector-dojo-dark.png)

### Same build under Harbor Support Desk light brand (`/workflows` as Playbooks)

![Workflow Studio rendered under the sample Harbor Support Desk light brand with Playbooks, Lifecycles, Records, and Jobs sidebar labels](assets/workflows-studio-support-light.png)
