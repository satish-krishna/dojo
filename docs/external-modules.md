# External modules

Status: specification, aligned with the merged Angular shell (`shell/`). Defines how an external module is built, branded, packaged via Native Federation, connected to its backend, and admitted into the Dojo shell, along with the Dojo platform pieces still required to host one.

## Architecture context

An external module consists of a federated Angular remote loaded by `shell/` at runtime and an optional module backend sitting behind the `.NET Dojo host`. The shell contract stays deliberately small (five primitives), while each module owns its internal UI and its own backend transport (for example `jig`'s operation registry and normalizing transport).

```mermaid
flowchart LR
    subgraph Browser["Browser (Angular Native Federation Host)"]
        SHELL["Dojo Shell (shell/)<br/>BrandService, Layout, Auth, Nav, Event Bus, Gated Save"]
        EXT["External Module Remote<br/>(federated Angular routes)"]
        SHELL -- "@satish-krishna/dojo-shell-contract<br/>(5 primitives only)" --> EXT
    end

    subgraph Host[".NET Dojo Host (BFF & Gateway)"]
        AUTH["Keycloak OIDC & Auth"]
        PROXY["Dynamic Reverse Proxy (YARP)<br/>HTTP + SSE/WebSockets"]
        DEPLOY["Deployment Bundle Server<br/>brand.json + modules.json"]
        RELAY["Realtime Event Relay"]
    end

    subgraph Services["Backend Services"]
        MODAPI["External Module Backend<br/>(reads, drafts, post-gate effects)"]
        GATE["Gate & Audit API<br/>(evidence checks + human approval)"]
    end

    SHELL --> AUTH & DEPLOY & RELAY
    EXT -- "/api/modules/{id}/*" --> PROXY --> MODAPI
    SHELL -- "Gated Save" --> GATE
    GATE -- "Post-approval effect dispatch" --> MODAPI
    GATE -- "State change events" --> RELAY
```

## Part 1: External module specification

### 1.1 Identity, branding and deployment registration

Dojo separates **how a deployment looks and names things** (`brand.json`) from **which modules are switched on and where they live** (`modules.json`). Neither is compiled into the shell, and neither introduces flavor-specific code paths.

A deployment mounts its bundle under `deployment/` (or previews one via `?deployment=<name>` from `deployments/<name>/`). To host external federated modules whose IDs were not known when `shell/` was built, `modules.json` extends the existing group layout with a `remotes` map (proposed `schemaVersion: 2`), while `brand.json` supplies the visible label, description and icon for every module enabled in `modules.json`:

```json
{
  "schemaVersion": 2,
  "groups": [
    { "id": "daily", "modules": ["home", "requests", "gate", "runs"] },
    { "id": "setup", "modules": ["knowledge", "workflows", "catalog"] }
  ],
  "remotes": {
    "requests": {
      "remoteEntry": "/remotes/requests/remoteEntry.json",
      "exposedRoutes": "./routes",
      "exposedManifest": "./manifest",
      "apiPrefix": "/api/modules/requests"
    }
  }
}
```

In `brand.json`, the deployment brands that same module ID using the existing `modules` structure (`label`, `description`, and `icon` as `seal:<one character>` or `icon:<name>` from `shell/src/app/brand/shell-icons.ts`):

```json
{
  "modules": {
    "requests": {
      "label": "Requests",
      "description": "Customer requests with a drafted reply for a person to approve.",
      "icon": "icon:inbox"
    }
  }
}
```

Each external remote also exports a static **Module Manifest** (`./manifest`) declaring its compatibility and backend/gate capabilities so the shell can verify it before mounting:

```json
{
  "schemaVersion": 1,
  "id": "requests",
  "version": "1.0.0",
  "contractRange": "^1.0.0",
  "requiredScopes": ["dojo.requests.read"],
  "supportsStreaming": true,
  "gateResourceTypes": ["support.reply", "support.escalation"]
}
```

An external module never hardcodes its own display label, seal, icon, or product name. Every module enabled in `modules.json` must have a matching entry in `brand.json`; a missing entry fails validation at startup and in `npm run check:brand`, rather than rendering a half-branded console.

### 1.2 Frontend packaging (Angular Native Federation)

An external module's frontend must meet the following packaging and runtime rules:

- **Build as an Angular Native Federation remote** emitting `remoteEntry.json` and standard ESM chunks.
- **Expose two entry points**: `./manifest` exporting `DOJO_MODULE_MANIFEST: DojoModuleManifest`, and `./routes` exporting `DOJO_MODULE_ROUTES: Routes` using Angular v22+ standalone components and signals.
- **Share singleton dependencies** via `federation.config.js`: `@angular/core`, `@angular/common`, `@angular/router`, `@angular/forms`, `rxjs`, `@spartan-ng/brain`, `@ng-icons/core`, and `@satish-krishna/dojo-shell-contract` (strict singleton, semver validated on load).
- **Align with shell component conventions**: standalone components without explicit `standalone: true` or `ChangeDetectionStrategy.OnPush`, signals for state, component-scoped ViewModels (never `providedIn: 'root'`), no `.subscribe()` in components or ViewModels, Signal Forms over Zod schemas, and portalled SpartanNG overlays (`*hlmDialogPortal`, `*hlmSelectPortal`, `*hlmSheetPortal`).
- **Maintain strict isolation**: no global CSS resets or `:root` overrides, no `window` globals, no direct mutation of shell DOM, and all subscriptions/listeners torn down via Angular `DestroyRef` when the module route deactivates.
- **Support reviewer seam outlines**: the module's root container carries `data-dojo-module="<moduleId>"` so the shell can visually outline module boundaries.

### 1.3 The shell contract (`@satish-krishna/dojo-shell-contract`)

Per [ui-shell.md](ui-shell.md), a module gets **five things from the shell and nothing else**, injected via Angular `InjectionToken`s exported by `@satish-krishna/dojo-shell-contract` (published to GitHub Packages on `v*` tags and GitHub Releases via `.github/workflows/publish-packages.yml`, alongside `@satish-krishna/dojo-module-harness` for local testing). External module repositories map `@satish-krishna:registry=https://npm.pkg.github.com` in `.npmrc` and install both packages before building.

#### 1. Auth (`DOJO_AUTH`)

```ts
export interface DojoUser {
  readonly subject: string;
  readonly displayName: string;
  readonly email: string;
  readonly scopes: readonly string[];
}

export interface DojoAuthPort {
  readonly user: Signal<DojoUser | null>;
  readonly isAuthenticated: Signal<boolean>;
  hasScope(scope: string): boolean;
  /** Returns a fresh access token when client-token mode is enabled, or null in pure BFF cookie mode. */
  getAccessToken(): Promise<string | null>;
}
```

Modules use `hasScope()` strictly for UI affordances. All authorization and named-approver identity verification happens server-side in the `.NET Dojo host` and Gate/module APIs.

#### 2. Navigation and page chrome (`DOJO_NAV`)

```ts
export interface DojoBreadcrumb {
  readonly label: string;
  readonly commands?: readonly string[];
}

export interface DojoCommandAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly primary?: boolean;
  readonly disabled?: Signal<boolean>;
  readonly execute: () => void;
}

export interface DojoNavIntent {
  readonly target: 'home' | 'gate-item' | 'run' | 'catalog-agent' | 'module';
  readonly id?: string;
  readonly moduleId?: string;
  readonly path?: string;
}

export interface DojoNavPort {
  setBreadcrumbs(items: readonly DojoBreadcrumb[]): void;
  setCommandBar(actions: readonly DojoCommandAction[]): void;
  navigate(intent: DojoNavIntent): Promise<boolean>;
}
```

The shell already mounts modules at `/:module` (with Home at `/`) inside its Azure-portal-style frame (`hlmSidebarWrapper`, top bar, collapsible sidebar, content inset). Through `DOJO_NAV`, a mounted module projects sub-breadcrumbs and page-level command bar actions into the shell frame and navigates across modules via typed `DojoNavIntent` objects without hardcoding another module's routes.

#### 3. Brand and theme (`DOJO_BRAND`)

`DOJO_BRAND` is the read-only public facade over the shell's `BrandService` (`shell/src/app/brand/brand.service.ts`) and `PreferencesService` (`shell/src/app/preferences/preferences.service.ts`):

```ts
export type DojoThemeMode = 'light' | 'dark';

export interface DojoBrandModuleMeta {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: string;
  readonly path: string;
}

export interface DojoBrandTerms {
  readonly gate: string;
  readonly run: string;
  readonly approver: string;
  readonly flavor: string;
}

export interface DojoBrandPort {
  readonly product: Signal<{ readonly name: string; readonly shortName: string; readonly tagline: string }>;
  readonly theme: Signal<DojoThemeMode>;
  readonly terms: Signal<DojoBrandTerms>;
  moduleMeta(moduleId: string): Signal<DojoBrandModuleMeta | null>;
}
```

Visual styling in an external module consumes the exact CSS custom properties injected on `:root` (light theme) and `:root.dark` (dark theme) by `brandCss()` (`shell/src/app/brand/brand-css.ts`), matching the unbranded fallback in `shell/src/styles.css`:

- **Surfaces and text**: `--background`, `--foreground`, `--card`, `--card-foreground`, `--popover`, `--popover-foreground`, `--primary`, `--primary-foreground`, `--secondary`, `--secondary-foreground`, `--muted`, `--muted-foreground`, `--accent`, `--accent-foreground`, `--destructive`, `--destructive-foreground`.
- **Borders and focus**: `--border`, `--input`, `--ring`, `--ring-opacity`.
- **Status (andon chips and alerts)**: `--success`, `--success-foreground`, `--warning`, `--warning-foreground`, `--info`, `--info-foreground`.
- **Sidebar tokens** (primarily shell chrome, available if a module uses nested navigation panes): `--sidebar`, `--sidebar-foreground`, `--sidebar-primary`, `--sidebar-primary-foreground`, `--sidebar-accent`, `--sidebar-accent-foreground`, `--sidebar-muted`, `--sidebar-muted-foreground`, `--sidebar-border`, `--sidebar-ring`.
- **Typography and shape**: `--font-sans`, `--font-mono`, `--radius`.

External modules must never ship hardcoded hex/rgb/hsl colors, font families, font files, logos, seals, or product names ("Dojo"). Component stylesheets use BEM classes in templates and Tailwind `@apply` layout-only utilities or `var(--...)` token references in CSS, enforced by the same Stylelint `declaration-strict-value` and ESLint `layout`/`seal` gates already running in `shell/`. Internal icons inside a module screen use standalone `NgIcon` with `provideIcons(...)` (never legacy `NgIconsModule`).

#### 4. In-app event bus (`DOJO_EVENT_BUS`)

```ts
export type DojoEventSeverity = 'info' | 'success' | 'waiting' | 'error';

export interface DojoBusEvent<T = unknown> {
  readonly id: string;
  readonly type: string;
  readonly sourceModule: string;
  readonly timestamp: string;
  readonly correlationId?: string;
  readonly payload: T;
  readonly notification?: {
    readonly title: string;
    readonly detail?: string;
    readonly severity: DojoEventSeverity;
    readonly actionIntent?: DojoNavIntent;
  };
}

export interface DojoEventBusPort {
  publish<T>(event: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>): void;
  /** Automatically unsubscribes when the provided DestroyRef is destroyed. */
  on<T = unknown>(
    typePattern: string,
    handler: (event: DojoBusEvent<T>) => void,
    destroyRef: DestroyRef,
  ): void;
}
```

Standard namespaced topics (`<domain>.<entity>.<verb>`) include `gate.submission.created`, `gate.checks.updated`, `gate.decision.recorded`, `run.status.changed`, `module.notification`, and `log.record`. Events with a `notification` block surface automatically in the shell's notifications flyout (the visible face of the bus). Events on `log.record` (or emitted via the `createDojoLogger(bus, moduleId)` helper exported by `@satish-krishna/dojo-shell-contract`) feed the shell's in-process OpenTelemetry `LoggerProvider` (`OtelActivityLoggerService`), which writes through an OTel `LogRecordExporter` into the abstracted in-session `ACTIVITY_LOG_STORE` (displayed at `/activity` as **User activity**, filterable by module, severity, category, and search) and supports additional OTel `LogRecordProcessor`s (such as a future OTLP sink) via `DOJO_OTEL_LOG_PROCESSORS`. The bus is strictly for reactive UI coordination, notifications, and session telemetry; it never carries authoritative state or enforces security.

Modules receive structured activity logging by default across four automatic seams: (1) `LoggingTransport` and `createLoggingInvoke` automatically log every typed operation and Tauri IPC command (including read `GET` calls at `info` severity) with inferred `sourceModule`, `duration_ms`, and a shared `correlationId`; (2) `dojoHttpLoggingInterceptor` automatically logs direct `HttpClient` requests made by external federated modules to `/api/modules/<id>/*` and attaches `X-Correlation-Id` without double-logging `Transport` calls; (3) `OtelActivityLoggerService` and `ShellNavService` automatically log module route transitions and `DOJO_NAV` command-bar clicks; and (4) `Dojo.Host`'s `ApiActivityLoggingMiddleware` logs all `/api/*` calls (both built-in and YARP-proxied) while propagating `X-Correlation-Id` into `X-Dojo-Correlation-Id`. For high-level UI interactions that do not hit HTTP (or run in standalone preview), modules can wrap any sync or async handler in a single `logger.track(label, () => ..., attributes)` call from `createDojoLogger(bus, moduleId)` to emit correlated `action` -> `result` / `failure` records with `duration_ms`.

#### 5. Gated-save helper (`DOJO_GATED_SAVE`)

```ts
export interface DojoGateProposal {
  readonly moduleId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly action: 'create' | 'update' | 'delete' | 'publish' | 'send';
  readonly title: string;
  readonly summary: string;
  readonly draftRef: string;
  readonly draftHash: string;
  readonly preview: {
    readonly format: 'diff' | 'markdown' | 'key-value';
    readonly content: unknown;
  };
  readonly contextRefs?: readonly string[];
  readonly workflowId?: string;
  readonly idempotencyKey: string;
}

export interface DojoGateSubmissionResult {
  readonly gateItemId: string;
  readonly status: 'pending_checks' | 'awaiting_approval' | 'rejected';
  readonly submittedAt: string;
}

export interface DojoGatedSavePort {
  submit(proposal: DojoGateProposal): Promise<DojoGateSubmissionResult>;
}
```

Every mutating save in an external module writes a content-hashed draft to the module's own backend and hands the `draftRef` and `draftHash` to `DOJO_GATED_SAVE.submit(...)`:

```mermaid
sequenceDiagram
    actor User
    participant ExtUI as External Module UI
    participant ModAPI as Module Backend
    participant Shell as Shell (Gated Save + Bus)
    participant Gate as Gate API
    actor Approver as Named Approver

    User->>ExtUI: Edit draft & click Save/Submit
    ExtUI->>ModAPI: POST /api/modules/{id}/drafts (draft only, no external effect)
    ModAPI-->>ExtUI: 201 Created { draftRef, draftHash }
    ExtUI->>Shell: gatedSave.submit({ draftRef, draftHash, preview, ... })
    Shell->>Gate: POST /api/gate/submissions
    Gate-->>Shell: 202 Accepted { gateItemId, status: pending_checks }
    Shell->>Shell: Publish "gate.submission.created" on Event Bus (Notifications Flyout)
    Gate->>Gate: Run automatic read-only evidence checks
    Approver->>Gate: Approve (verified Keycloak human identity)
    Gate->>ModAPI: POST /internal/effects/execute (signed gate approval + draftRef + draftHash)
    ModAPI-->>Gate: 200 OK (effect applied & recorded)
    Gate-->>Shell: Realtime relay -> "gate.decision.recorded" on Event Bus
    Shell-->>ExtUI: Event delivered -> UI refreshes
```

### 1.4 Backend and reverse-proxy contract

When an external module has a backend service:

- **All browser traffic routes through the `.NET Dojo host`** under `/api/modules/<moduleId>/*`. Direct browser-to-module-backend calls and ad-hoc CORS configurations are prohibited.
- **Internal transport stays inside the module**: a module may adopt `jig`'s operation registry and `NormalizingTransport` pattern (already demonstrated in `shell/src/app/contracts/` and `shell/src/app/transport/`), or use standard HTTP against its proxy prefix. Note that `jig` does not yet define a streaming/event operation kind, so modules requiring live streams (SSE or WebSockets) expose `/api/modules/<moduleId>/events` through the host proxy with response buffering disabled.
- **Host-injected headers**: the `.NET Dojo host` strips untrusted client copies and injects `Authorization` (or verified identity headers), `X-Dojo-Correlation-Id`, `X-Dojo-Flavor`, and `X-Dojo-Module-Id`.
- **No side effects prior to Gate approval**: user-facing endpoints handle reads and drafts only. External side effects (sending replies, publishing, merging, mutating governed records) execute exclusively via an internal endpoint (e.g., `POST /internal/effects/execute`) authenticated to the Gate/Workflow engine and verifying that `draftHash` matches the approved draft.
- **Operational endpoints**: `GET /healthz` (liveness), `GET /readyz` (readiness), and `GET /meta` (module version, supported shell contract version, and `gateResourceTypes`).

### 1.5 Admission checklist

Consistent with Dojo's principle that admission is itself a gated workflow, an external module enters a deployment's `modules.json` only after passing:

- **Federation & contract check**: valid `./manifest` and `./routes`, compatible `@satish-krishna/dojo-shell-contract` semver range, clean load and teardown.
- **Lazy loading & bundle budgets**: every module route uses `loadComponent` or `loadChildren` (enforced for shell routes by `app.routes.spec.ts` and `npm run check:bundles`); lazy module chunks stay within `120 kB` raw warning / `150 kB` raw error per chunk, and component CSS stays within `2 kB` warning / `4 kB` error.
- **White-labelling check**: passes ESLint (`seal`/`layout`/`shape`) and Stylelint (`declaration-strict-value`) with zero hardcoded colors, fonts, or product names; passes `npm run check:brand` (schema, assets, WCAG AA 4.5:1 text and 3:1 focus ring in both themes) against at least two brand bundles (such as `deployments/dojo` and `deployments/support-example`).
- **Gated-save invariant**: every mutating UI flow goes through `DOJO_GATED_SAVE`; module backend rejects unapproved external effects and verifies `draftHash` on execution callbacks.
- **Security & CSP**: no `eval`, no external font/script CDNs, no global CSS leakage, and no client-side approval spoofing.
- **Isolation & resilience**: runtime or API failure stays contained inside the module outlet without breaking the shell.
- **No domain data**: module repository contains code and clearly marked test fixtures only.

## Part 2: Dojo platform pieces — what exists vs. what remains

`shell/` and `host/` now implement the core foundation for hosting external federated modules. The table below tracks each platform piece and what remains.

### Current status and gaps

| # | Platform piece | Layer | Status | Details / remaining work |
| --- | --- | --- | --- | --- |
| 1 | Console frame, sidebar, topbar, theme toggle, breadcrumbs, command bar | `shell/` | **Built** | `App` + `ModulePage` render `DOJO_NAV` sub-breadcrumbs, per-page command bar actions, `data-dojo-module` attributes, and the topbar notifications flyout. |
| 2 | Brand engine (`BrandService`, `brandCss`, `ModuleIcon`, `styles.css` fallback) | `shell/` | **Built** | Wrapped behind `DOJO_BRAND` (`ShellBrandService`). |
| 3 | Open brand & module schemas (`brand.schema.ts`, `modules.json` v1/v2) | `shell/` | **Built** | Open kebab-case module IDs, `schemaVersion: 2` `remotes` map, and `validateDeploymentCrossFile()` enforced in both `BrandService` and `check:brand`. |
| 4 | White-label, lint, contrast, responsive & boot CI gates | `shell/` | **Built** | Core checks (`lint`, unit tests, `check:brand`, `check:responsive`) run on push and PR; extended gates run per PR. Reusable npm preset publishing for external repos remains. |
| 5 | `jig` operation registry & HTTP/IPC transport | `shell/` | **Built** | Covers `deployment.brand`, `deployment.modules`, `auth.me`, and `gate.submit`. Streaming operation kind in `jig` remains open for Runs/Code. |
| 6 | `@satish-krishna/dojo-shell-contract` package | Shared SDK | **Built** | `shell/libs/shell-contract/` defines all 5 `InjectionToken`s, `DojoModuleManifest` schema, and `isContractCompatible()`. |
| 7 | Remote module loader & Native Federation host | `shell/` | **Partially built** | `RemoteModuleLoaderService` validates manifests, ID parity, and semver and isolates errors; `@angular-architects/native-federation` bundler wiring and a standalone federated remote build remain next. |
| 8 | In-app event bus (`DOJO_EVENT_BUS`) + notifications flyout | `shell/` | **Built** | `ShellEventBusService` (`DestroyRef` cleanup, wildcard matching, fault isolation) wired to the portalled SpartanNG notifications sheet in the topbar. |
| 9 | Gated-save client helper (`DOJO_GATED_SAVE`) | `shell/` | **Built** | `ShellGatedSaveService` submits via `GateOperations` (`gate.submit`) and publishes white-labelled `gate.submission.created` notifications. |
| 10 | Module dev harness (`@satish-krishna/dojo-module-harness`) | Dev tooling | **Built** | `shell/libs/module-harness/` provides `provideModuleHarness()` with all 5 contract fakes, spies, and live engineering/support brand + light/dark switching. |
| 11 | `.NET Dojo host`: Keycloak OIDC BFF + YARP reverse proxy | `host/` | **Built** | `Dojo.Host` configures Keycloak OIDC cookies, exposes `/api/auth/me`, and dynamically proxies `/api/modules/{id}/*` via YARP with `X-Dojo-*` header sanitization and identity forwarding. |
| 12 | `.NET Dojo host`: Startup brand/module validator & server | `host/` | **Built** | `BrandBundleValidator` checks schema, assets, cross-file coverage, and WCAG AA contrast (4.5:1 text, 3.0:1 rings) in both themes and fails fast at startup. |
| 13 | `.NET Dojo host`: Realtime event relay (SSE) + `ShellEventRelayService` | `host/` & `shell/` | **Built** | `EventRelayHub` streams `/api/events` SSE frames; `ShellEventRelayService` bridges incoming frames into `DOJO_EVENT_BUS`. |
| 14 | MVP Gate & audit API + HMAC-signed effect callback | `host/` | **Built (MVP)** | `GateService` handles idempotent submissions, immutable audit trail, human-only approvals (`403` on anonymous/agent actors), and `X-Dojo-Signature-256` callbacks; durable DB + Shokunin workflow engine integration remain next. |

### Recommended build order

```mermaid
flowchart TD
    P0["Phase 0: Contracts & Schema Evolution<br/>1. Evolve brand.schema.ts & modules.json (open slugs + remotes)<br/>2. Publish @satish-krishna/dojo-shell-contract (5 tokens + manifest)<br/>3. Build @satish-krishna/dojo-module-harness (local mock shell + brand switcher)"]
    P1["Phase 1: Shell Federation & Bus<br/>4. Wire Angular Native Federation + dynamic loader + error boundary<br/>5. Build In-App Event Bus + Notifications Flyout<br/>6. Complete DOJO_NAV (breadcrumbs, command bar, intents, seam toggle)"]
    P2["Phase 2: .NET Dojo Host<br/>7. Keycloak OIDC + YARP dynamic proxy (HTTP + SSE)<br/>8. Startup brand/module bundle validator & server<br/>9. Realtime Event Relay (Host -> Shell Event Bus)"]
    P3["Phase 3: Gated-Save Loop<br/>10. Gate & Audit API (MVP submissions + human approval)<br/>11. DOJO_GATED_SAVE client helper<br/>12. Signed post-approval effect callback to module backends"]
    P4["Phase 4: Proof Point<br/>13. Reference external module (e.g. Support Requests)<br/>verified in both dojo and support-example brands"]

    P0 --> P1 & P2
    P1 & P2 --> P3 --> P4
```

Publishing **Phase 0** first unblocks external module teams immediately: they can build and verify modules against `@satish-krishna/dojo-shell-contract` and both existing brand bundles (`dojo` and `support-example`) while Phases 1–3 of the shell and `.NET` host are built in parallel.

## Open design decisions

1. **Auth model (BFF cookie vs. browser JWT)**: default to a `.NET` BFF cookie session (where the host attaches the Keycloak Bearer token server-side on proxied requests so module JS cannot exfiltrate tokens), exposing `user` and `hasScope()` via `DOJO_AUTH`, and reserve `getAccessToken()` only for modules with a verified need to call an unproxied API.
2. **Trust boundary**: Native Federation shares a browser origin and Angular injector tree with the shell, so external modules must be admitted/vetted modules rather than untrusted third-party scripts (untrusted code would require a separate sandboxed iframe adapter).
3. **Gate review previews**: start with declarative structured previews (`diff`, `markdown`, `key-value`) rendered inside the Gate module; defer federated custom preview widgets (`./gate-preview`) to v2 if needed.
4. **Effect dispatch mechanism**: confirm whether Gate-to-module post-approval execution uses a synchronous signed HTTP callback (`POST /internal/effects/execute`) or an asynchronous message broker/outbox.
