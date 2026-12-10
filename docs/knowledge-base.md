# Knowledge Base module

Status: implemented across portable kit tooling (`knowledge/`), `.NET 10` Dojo host API (`/api/modules/knowledge/*`), and white-labelled Angular shell module (`knowledge`). Defines how engineering teams package multi-system application context and UI screenshots so non-technical stakeholders without Git access can browse capabilities, detect updates, query multiple systems in Claude Desktop or Claude Code, and draft grounded intents.

## Goals

Non-technical stakeholders (product owners, business analysts, domain leads, operations teams) need to ask *"What is possible today?"* and *"What is missing for my new idea?"* across one or more applications, and then turn those findings into new intents and specifications. Because they do not have Git access, the Knowledge Base publishes each repository's business docs, through Dojo's Gate, to people who never open the repository.

## One set of docs per repository: the context folder

A repository keeps one set of business docs, its context folder `intent/<system>/context/<repository>/`, written once and refreshed by the hoshin plugin's `context` skill. It follows progressive disclosure: a short `overview.md` (front matter `system`, `repository`, `source_commit`, `date`, and optionally `name`, `owner`, `domain`, `tags`, `version`, `freshness_sla_days` and a `distribution` map) links down to `rules.md` (numbered rules `C<n>`, each with its provenance), `capabilities.md` (the capability table: `cap.<slug>`, status, actors, limits, related systems, screenshots), `data-and-concepts.md` (terms and the identifiers systems share), `integrations.md`, `constraints-and-gaps.md` (known gaps `gap.<slug>` and oddities), optional Mermaid `workflows.md` and optional `screenshots/`. hoshin's `tools/GRAMMAR.md`, section Context, owns the layout, and its context check holds every file to it and refuses anything that looks like a credential.

The Knowledge Base reads that folder **as it is**: `knowledge/mcp/context-folder.mjs` for the kit tooling and MCP servers, and `ContextFolderReader` in `Dojo.Host`. Capability IDs become `cap.<repository>.<slug>`, the version is the `version` front matter or else the `date` as `YYYY.M.D`, and the summary is the first paragraph of `## Purpose`. Nothing is generated or committed beside the folder. Dojo's own entry is `intent/dojo/context/dojo/`, which the host loads through `Host:Knowledge:ContextPath` (an `intent` folder) and desktop builds stage as `catalog/systems/dojo/`. Earlier kits (`manifest.json` + `capabilities.json` + Markdown) still load.

## End-to-end flow

```mermaid
flowchart LR
    subgraph Producer["Engineer / Repository Side"]
        REPO["Target App Repository"]
        SKILLS["hoshin context skill (context folder)"]
        PMCP["Publisher MCP (dojo-knowledge-publisher)"]
        REPO --> SKILLS --> PMCP
    end

    subgraph Dojo["Dojo Platform (.NET 10 Host + Angular Shell)"]
        KBAPI["Knowledge Base API (/api/modules/knowledge/*)"]
        GATE["Gate & Audit API (secret scan + human approval)"]
        RELAY["SSE Event Relay (/api/events)"]
        KBUI["Knowledge Base UI (white-labelled module)"]
    end

    subgraph Consumer["Non-Technical User (Local Folder + Claude)"]
        LINK["SharePoint / Teams Link or ZIP Download"]
        FOLDER["Local Workspace (CLAUDE.md + .claude/skills + systems/ + index.html)"]
        CLAUDE["Claude Desktop / Claude Code (+ optional Reader MCP)"]
    end

    PMCP -- "Validate & submit draft" --> KBAPI
    KBAPI -- "Submit proposal" --> GATE
    GATE -- "Approved effect" --> KBAPI
    GATE -- "State event" --> RELAY --> KBUI
    KBAPI -- "Browse, search, diff, ZIP download" --> KBUI
    KBUI -- "Download ZIP or open SharePoint link" --> LINK --> FOLDER --> CLAUDE
    CLAUDE -. "Optional freshness check & intent draft" .-> KBAPI
```

## Multi-system package format

Every downloaded single- or multi-system ZIP archive is a self-contained folder ready for **Claude Desktop** or **Claude Code** on the user's machine, plus an offline browser viewer (`index.html`):

- `CLAUDE.md`: Grounding instructions loaded automatically by Claude (check freshness first, cite `[systemId / cap.*]`, separate supported vs. missing, reference captured screenshots).
- `workspace-manifest.json`: Exact `systemId`, `version`, `sha256`, `generatedAt`, `freshnessSlaDays`, optional SharePoint/Teams URL, and `freshnessEndpoint`.
- `.claude/skills/`: Bundled consumer skills (`system-enquiry`, `gap-analysis`) so Claude follows consistent workflows out of the box.
- `systems/<systemId>/`: Each system's docs: its context folder as it is (`overview.md` linking down to `rules.md`, `capabilities.md`, `data-and-concepts.md`, `integrations.md`, `constraints-and-gaps.md`, `workflows.md` and `screenshots/*`), plus the `manifest.json` and `capabilities.json` records the host writes when it builds the download. An earlier kit brings its own files.
- `cross-system/`: **Auto-synthesized** whenever two or more systems are bundled (`landscape.md` with a Mermaid dependency graph derived from declared integrations, and `shared-concepts.md` highlighting shared identifiers such as `Customer ID` or `Invoice ID`).
- `articles/`: Selected Knowledge Base articles and playbooks (extensible via `knowledge/schemas/kb-article.schema.json`).
- `index.html`: Zero-dependency offline HTML viewer so users can visually browse capabilities, gaps, and screenshots directly from a local or OneDrive-synced folder.

## Skills and MCP tooling

All portable tooling lives under `knowledge/` with zero external runtime dependencies beyond Node 22+:

- **Writing the docs:** the hoshin plugin's `context` skill writes and refreshes a repository's context folder; Dojo ships no producer skills of its own.
- **Consumer skills (`knowledge/skills/consumer/`):** `system-enquiry` and `gap-analysis`, copied automatically into `.claude/skills/` inside every downloaded workspace. A new intent is written in the system's own repository with the hoshin `intent` skill.
- **Publisher MCP (`knowledge/mcp/knowledge-publisher-mcp.mjs`):** Exposes `list_systems`, `get_published_kit`, `validate_kit`, `diff_kits`, `build_workspace`, and `submit_kit_draft`.
- **Reader MCP (`knowledge/mcp/knowledge-reader-mcp.mjs`, optional):** Exposes `check_workspace_freshness`, `search_capabilities`, `get_system_section`, `list_screenshots`, and `submit_intent_draft` for local Claude Desktop or Claude Code sessions.
- **Installable Engineer Producer Plugin (`npm run build:kb-plugin` / `knowledge/scripts/build-producer-plugin.mjs`):** Packages the Publisher MCP, schemas, templates, standalone `scripts/package-kit.mjs` CLI (which packages a context folder as it is), and `install.mjs` into a self-contained Claude Code plugin bundle (`dojo-knowledge-producer-plugin.zip` + `.sha256`) so engineers can load it via `claude --plugin-dir` or install it into any application repository (`node install.mjs --target <repo>`).

## Pluggable per-system distribution, runtime registration, and freshness detection

Each system in the Knowledge Base declares its own `distribution` source (`type`, `baseLocation`, optional `assetName`, `pointerAsset`, `pageId`, `browseUrl`, and server-side `authProfileRef`) in `manifest.json` or via runtime registration (`POST /api/modules/knowledge/sources`, persisted to `<dataDir>/context/kb-registry.json` via `Host:DataPath` or overridden by `Host:Knowledge:RegistryPath` so runtime-added KB modules survive restarts):

- **`github-release`:** Queries GitHub Releases (`/repos/{owner}/{repo}/releases/latest`), reads the lightweight `<systemId>-latest.json` pointer (or `.sha256` sidecar) emitted by the producer skills and `knowledge/scripts/build-dojo-kit.mjs`, and downloads assets via GitHub's API asset endpoint (stripping `Authorization` on signed `302` redirects). Works anonymously for public repos and supports **private repos** via server/environment PAT (`Host__Knowledge__AuthProfiles__<ref>__Token`, `DOJO_GITHUB_TOKEN`, or `GITHUB_TOKEN`) without ever exposing secrets to manifests or the browser.
- **`confluence-attachment`:** Queries Confluence REST API (`/api/v2/pages/{pageId}/attachments`) using server-side Basic or Bearer auth (`authProfileRef` or `DOJO_CONFLUENCE_TOKEN` / `CONFLUENCE_TOKEN`), inspects `<systemId>-latest.json` or attachment versions, and downloads the ZIP attachment.
- **`shared-folder`:** Scans a local, UNC, or OneDrive/SharePoint-synced folder for `<systemId>-latest.json` or versioned `manifest.json` directories and imports packages completely offline.
- **`sharepoint-link`:** Preserves zero-Graph download-and-link distribution using a browser link (`browseUrl`).
- **`repository`:** A git repository whose context folder the Knowledge Base reads as it is. `baseLocation` is an `https://` URL that the host clones directly into `<dataDir>/context/<systemId>/` (configurable via `Host:DataPath` or `Host:Knowledge:RepositoriesPath`), one partial clone per source; `channel` names the branch it follows (empty follows the repository's default branch). **Pull latest** fetches that branch, resets the clone to it and reads `intent/<system>/context/<systemId>/`, so the Knowledge Base shows only what is merged there; **Check upstream** compares the branch's latest commit (`git ls-remote`) with the local clone's `HEAD`. A private repository's token comes from `authProfileRef` (or `DOJO_GITHUB_TOKEN` / `GITHUB_TOKEN`) and reaches git through its environment (`GIT_CONFIG_*`), never the URL, the command line or the clone's configuration; a URL with credentials in it is refused. Where `Host:Knowledge:AllowLocalRepositories` is on, which the desktop app sets, `baseLocation` may also be an absolute folder on this machine, read in place, or a `file://` URL; a shared host refuses both. A repository with no context folder yet is refused on pull with a pointer to the hoshin `context` skill. The host needs `git` on its `PATH`.
- **`http-index`:** Fetches `<baseLocation>/<systemId>-latest.json` and downloads the referenced ZIP over HTTP/HTTPS with optional `authProfileRef` Bearer auth.

When **Pull latest** runs (`POST /api/modules/knowledge/systems/{id}/pull-upstream`), `Dojo.Host` verifies the SHA-256 digest, extracts package sources with zip-slip protection into `<dataDir>/context/<systemId>/<version>/` (or syncs repository clones in `<dataDir>/context/<systemId>/`), loads the updated version live, and publishes an SSE notification. Users can also click **Launch `<Assistant>`** in the toolbar to sync the selected systems locally and start their configured AI assistant (for example Claude Code, Claude Desktop, VS Code, Cursor, or a custom CLI configured in `/settings`) directly inside the synced workspace folder.

Local workspace freshness checks continue to work through three complementary layers:

1. **Per-user download ledger & upstream probes:** Whenever a user downloads a bundle or clicks **Check upstream**, the backend compares local versions and SHA-256 hashes against both the host catalog and each system's upstream distribution provider, surfacing an **Updated context available** banner, capability/gap diffs, and `DOJO_EVENT_BUS` notifications.
2. **Local manifest check in UI:** Users can open **Check local folder** in the Knowledge Base UI and paste (or load) their local `workspace-manifest.json` to compare every bundled system against the latest approved versions.
3. **Reader MCP check inside Claude:** Calling `check_workspace_freshness` from Claude Desktop or Claude Code checks the local `workspace-manifest.json` against `POST /api/modules/knowledge/freshness` before answering questions or drafting an intent.

## Gated publishing and white-labelling

- **No side effects prior to Gate approval:** Registering a system, publishing a new system context version, publishing a KB article, or submitting a drafted intent writes a content-hashed draft via `POST /api/modules/knowledge/drafts` (running automated secret/PII scans and token-budget checks) and submits a proposal via `DOJO_GATED_SAVE`. Approved effects execute only after a named human approves at the Gate.
- **White-labelled by configuration:** Module slug `knowledge` is already defined in `modules.json` and branded in `brand.json` (zero hardcoded product names, colors, fonts, or icons).
- **No domain data in the repository:** Sample fixtures under `knowledge/samples/` (`acme-billing` v1.0.0/v1.1.0, `acme-claims` v1.0.0, synthetic SVG screenshots, and a sample KB article) are clearly marked fictional fixtures.

## Packaging alternatives (including .NET MAUI)

Because the Knowledge Base backend (`/api/modules/knowledge/*`), kit folder format, and MCP servers are client-agnostic, multiple packaging options can coexist without duplicating business logic.

| Packaging option | Best fit | Strengths | Trade-offs |
| --- | --- | --- | --- |
| **Dojo Web Module (`shell/` + `Dojo.Host`) + ZIP / SharePoint Link** *(built now)* | Enterprise rollout to non-technical users with zero IT install friction | Works on Windows, macOS, and Linux in any browser; 100% white-labelled; shares Keycloak BFF auth, Gate approvals, and SSE notifications; zero installer signing or Intune packaging. | Cannot directly write into arbitrary local folders without user download/extract (or manual SharePoint sync). |
| **Bundled Offline HTML Viewer (`index.html` inside every ZIP)** *(built now)* | Offline browsing right inside a OneDrive/SharePoint synced folder | Zero install, zero server needed; double-clicking opens systems, capabilities, gaps, and screenshots immediately. | Read-only snapshot; relies on Dojo UI or Reader MCP for live update checks and gated intent submission. |
| **.NET MAUI / MAUI Blazor Hybrid Desktop Companion** | Organizations standardized on Windows/macOS managed desktops wanting a native `.NET 10` sync app | Native local filesystem access (auto-syncs `knowledge-workspace/` to local disk or OneDrive folder, checks `workspace-manifest.json` on startup, one-click *"Open in Claude"* and automatic Claude Desktop `claude_desktop_config.json` MCP registration); shares `.NET 10` C# models and auth libraries with `Dojo.Host`. | **No official Linux desktop support**; requires MSIX/Intune signing on Windows and Apple Developer notarization on macOS; pure MAUI XAML duplicates the Angular shell UI unless hosting the web module inside a `WebView` or Blazor Hybrid shell; sits outside Dojo's Native Federation web console. |
| **Tauri Desktop Wrapper over `shell/` + `.NET 10` Sidecar (`desktop/`)** *(built now)* | Cross-platform desktop companion aligned with existing Dojo/Kata architecture | `shell/` already includes `@tauri-apps/api` and `jig`'s dual HTTP/IPC transport (`ROUTES` + `COMMANDS`); reuses the exact white-labelled Angular UI with zero UI duplication; launches the self-contained `.NET 10` `Dojo.Host` sidecar on a random loopback port and syncs multi-system Claude workspaces directly to disk (`~/Documents/KnowledgeBase/`) via `desktop/` + `.github/workflows/desktop.yml`. | Requires Rust for desktop shell commands and Authenticode / Apple code signing for enterprise distribution. |
| **Electron Desktop Wrapper over `shell/`** | Windows-first TypeScript teams wanting bundled Node.js for local MCP execution | 100% TypeScript/JavaScript stack; identical Chromium rendering across Windows and macOS; bundles Node.js (`ELECTRON_RUN_AS_NODE=1`) so `knowledge-reader-mcp.mjs` runs on non-technical PCs with zero separate Node install; mature MSI/NSIS/Intune auto-update ecosystem. | ~120–180 MB installer and higher RAM (~200–400 MB); requires adding an Electron preload/IPC bridge alongside `jig`'s `IpcTransport` and regularly patching bundled Chromium CVEs. |
| **CLI / MCP-only (`node` or `dotnet tool`)** | Engineers and technical power users | Scriptable in CI/CD and directly composable inside Claude Code. | Too technical as the primary browsing and discovery surface for non-technical business users. |

### Recommendation on desktop packaging (.NET MAUI, Tauri, and Electron)

Keep the **Dojo Web Module + downloadable/SharePoint folder + bundled offline `index.html`** as the zero-install default for all users. If you later add an optional Windows-first desktop sync companion (*auto-sync folder, freshness toast, one-click "Open in Claude"*): pick **Tauri** to plug directly into `shell/`'s existing `jig` `IpcTransport` and Kata's Rust stack with an ~8–15 MB footprint; pick **Electron** if you want a pure TypeScript wrapper with Node.js already bundled to execute `knowledge-reader-mcp.mjs` on business desktops; or pick **.NET MAUI** if a pure `.NET/C#` team wants a lightweight Windows tray/sync companion without Rust or Chromium/Node packaging.

## In-app Context Docs & Mermaid diagram reader

Users land directly on the **Docs & Diagrams** view with a compact single-row header strip (`module icon`, system selector, inline tabs, single primary **Launch `<Assistant>`** CTA, and an **Actions** slide-over sheet for bundle download, upstream checks, runtime sources, local folder freshness, and Gate submissions) so the knowledge content and diagrams occupy ~85% of the viewport immediately. Users can browse every system's sanitized Markdown context files (`overview.md`, `capabilities.md`, `workflows.md`, `data-and-concepts.md`, `integrations.md`, `constraints-and-gaps.md`, and `changelog.md`), Knowledge Base articles, and version changelogs without downloading a ZIP first. The reader uses a zero-dependency GitHub-Flavored Markdown AST parser (`shell/src/app/shared/markdown/markdown-ast.ts`) and a strict-CSP, white-labelled Mermaid SVG DOM renderer (`shell/src/app/shared/markdown/mermaid-renderer.ts`) supporting `flowchart`/`graph` (with subgraphs, node shapes, and labeled connectors), `sequenceDiagram`, `stateDiagram`/`stateDiagram-v2`, `erDiagram`, and `classDiagram`.

- **Zero `innerHTML` & strict-CSP safe:** Markdown renders through declarative Angular control flow with URL allowlisting (`http:`, `https:`, `/`, `#`), and Mermaid SVGs are built via `document.createElementNS` using brand CSS tokens (`var(--card)`, `var(--secondary)`, `var(--border)`, `var(--primary)`, `var(--foreground)`, `var(--muted-foreground)`), so diagrams automatically adapt to any white-labelled brand bundle and dark/light theme toggle while passing `npm run check:csp` and `npm run check:bundles`.
- **Interactive controls & Focus view:** Every diagram auto-fits cleanly at 100% zoom and provides zoom `-`/`+`/`Reset`, a **Diagram ↔ Source** toggle, and one-click **Copy**. Clicking **Focus view** (or pressing `Esc` to exit) hides the header strip and doc rail for a full-width reading canvas. Inside **Explorer**, the auto-synthesized system landscape renders as an interactive Mermaid diagram where clicking any system node jumps straight to that system's Context Docs.

## Screenshots

The two Docs & Diagrams captures come from the portable Tauri desktop app against the live `.NET 10` Dojo host and the bundled Dojo Platform kit. The rest are the production Angular `shell/` build in sample fixture mode, with the clearly marked fictional systems from `knowledge/samples/`.

### In-app Context Docs & Mermaid Architecture Flowchart (`/knowledge`)

![Knowledge Base Context Docs & Diagrams tab rendering overview.md and an embedded Mermaid architecture flowchart](assets/knowledge-context-docs.png)

### In-app Workflows & Mermaid Sequence Diagram (`/knowledge`)

![Knowledge Base Context Docs & Diagrams tab rendering workflows.md with an interactive Mermaid sequence diagram](assets/knowledge-context-workflows.png)

### Default brand — Dojo (Engineering flavor, dark theme)

![Knowledge Base module in Dojo dark theme showing multi-system table, update available banner, capabilities, known gaps, and captured UI screenshots](assets/knowledge-dojo-dark.png)

### Sample brand — Harbor Support Desk (Domain flavor, light theme, same build)

![Same compiled Knowledge Base module rendered in Harbor Support Desk light theme](assets/knowledge-support-light.png)

### Cross-system explorer and auto-synthesized landscape

![Cross-system search across capabilities, known gaps, glossary concepts, and KB articles plus auto-synthesized landscape](assets/knowledge-cross-system.png)

### Local folder freshness check dialog

![Local workspace-manifest.json freshness dialog flagging outdated Sample Billing Core v1.0.0 vs v1.1.0](assets/knowledge-freshness-dialog.png)
