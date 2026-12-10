# Desktop Settings, Portable Packaging, and Shared Status Ticker

This document specifies three cross-cutting shell and desktop capabilities: the `/settings` runtime configuration route (including the unified Dojo data folder), zero-install portable desktop packaging, and the shared `DOJO_STATUS_MESSAGES` / `<app-status-ticker>` mechanism used for Coming Soon views and module progress indicators.

## Progressive summary

- **Settings (`/settings`):** Accessible from the shell top bar gear icon; lets the user choose where the Dojo **Data folder** lives (`Host:DataPath`), configure an optional external host/sidecar URL, set the Knowledge Base workspace export folder, configure the AI assistant launcher, and switch workflow engine mode (`embedded` vs `remote`), with live `/healthz` connection testing and instant sidecar reconfiguration in desktop mode.
- **Unified data folder layout (`Host:DataPath`):** Choosing one data folder anchors all host-managed state in four predictable subfolders: `workflows/shokunin.db` (embedded SQLite store for workflows, statecharts, Gate, and catalog admission history), `catalog/` (one subfolder per agent: `<id>/agent.json` and `retired/<id>/agent.json`, plus `upstream.json`), `context/` (Knowledge Base cloned sources and `kb-registry.json`), and `repos/` (Git repositories cloned from user-supplied URLs for Hoshin SDLC changes).
- **Portable desktop packaging (`desktop/scripts/package-portable.mjs`):** Builds a self-contained, zero-install distribution (`dojo-desktop[.exe]`, self-contained `.NET 10` `dojo-host[.exe]`, `kata[.exe]`, staged `resources/`, `data/`, and `portable.marker`) archived as `.zip` (Windows) or `.tar.gz` (Linux/macOS) with a `.sha256` checksum.
- **Shared status messages & Coming Soon (`DOJO_STATUS_MESSAGES` + `<app-status-ticker>`):** Exposes a shared contract token in `@satish-krishna/dojo-shell-contract` where modules push their own categories of rotating messages and render them via `<app-status-ticker>` for both Coming Soon module frames and active operation progress.

## Architecture

```mermaid
flowchart LR
    SETTINGS["Settings route (/settings)"] --> OPS["DesktopSettingsOperations"]
    OPS -- "Tauri IPC (desktop_*)" --> RUST["Tauri SidecarState (sidecar.rs)"]
    OPS -- "Web fallback" --> LS["Browser localStorage"]
    RUST -- "Persists JSON" --> CFG["desktop-settings.json (app config dir or ./data/ in portable mode)"]
    RUST -- "Restarts with Host__DataPath" --> HOST[".NET 10 Dojo.Host"]
    HOST --> WF["<data>/workflows/shokunin.db"]
    HOST --> CAT["<data>/catalog/<agent-id>/agent.json"]
    HOST --> CTX["<data>/context/<source-id>/"]
    HOST --> REPOS["<data>/repos/<repo-id>/"]
    MOD["Any Dojo module or ModulePage"] --> TOKEN["DOJO_STATUS_MESSAGES (ShellStatusMessagesService)"]
    TOKEN --> TICKER["Shared <app-status-ticker> (hlm-progress)"]
```

## Settings route (`/settings`)

The `/settings` route is lazy-loaded (`shell/src/app/settings/settings-page.ts`, backed by `SettingsPageViewModel` and `DesktopSettingsOperations`) and adapts automatically to the active brand bundle and runtime wire:

- **Data folder:** Sets the root directory (`Host__DataPath`) where the local `.NET 10` sidecar stores `workflows/shokunin.db`, `catalog/`, `context/`, and `repos/`. Leave blank to use the default app data directory (or `./data` in portable mode). Saving restarts the local sidecar against the chosen folder immediately; `desktop-settings.json` stays in Tauri's app config directory (or `./data/` in portable mode) so the app remembers the chosen folder across launches.
- **Sidecar / Host URL:** Leave blank to run the bundled local `.NET 10` sidecar on an ephemeral `127.0.0.1` port, or enter an `http://` / `https://` base URL of a shared `Dojo.Host` instance. Use **Test connection** to probe `/healthz` before saving.
- **Knowledge Base workspace export folder:** Sets the local root directory where downloaded Claude Desktop / Claude Code workspaces extract when synced from the desktop app (defaults to `Documents/KnowledgeBase`, or `./data/workspaces` in portable mode).
- **AI assistant launcher:** Pick a preset (**Claude Code**, **Claude Desktop**, **VS Code**, **Cursor**, **Codex CLI**) or enter any custom assistant label and launch command template (supporting `{folder}` placeholder expansion; the desktop wrapper also sets the process working directory to the synced KB workspace folder). Clicking **Launch `<Assistant>`** in the Knowledge Base syncs the selected systems and launches the assistant directly in desktop mode (or downloads the bundle and displays the exact launch command in web browser mode).
- **Workflow engine (`Host__Shokunin__*`):** Choose between the default **embedded** local SQLite store under `<data>/workflows/shokunin.db` and **remote** mode (proxying `/api/modules/workflows/*` to an external workflow engine URL). See [docs/workflows.md](workflows.md).
- **Active runtime paths:** Shows the effective endpoint, data folder root, derived `catalog/`, `context/`, `repos/`, and `workflows/` paths, workspace export folder, assistant launcher, and settings storage path, with quick buttons in desktop mode to open the data folder or workspace folder in the OS file manager.
- **Runtime behavior:** In Tauri desktop mode, saving writes `desktop-settings.json` and restarts or switches the sidecar live without closing the app. In web browser mode, preferences persist cleanly in `localStorage`.

![Settings route for configuring the unified data folder, sidecar or host URL, workspace export folder, and active runtime paths](assets/shell-settings.png)

## Shared status messages (`DOJO_STATUS_MESSAGES`) and `<app-status-ticker>`

Any in-shell or external module can inject `DOJO_STATUS_MESSAGES` from `@satish-krishna/dojo-shell-contract` (also provided automatically in `@satish-krishna/dojo-module-harness`) to register its own category of rotating geeky progress or waiting messages:

- **Built-in categories (`DOJO_MESSAGE_CATEGORIES`):** `waiting`, `loading`, `syncing`, and `building`. Unknown or empty categories fall back cleanly to `waiting`.
- **Module registration:** Call `statusMessages.register('my-module.progress', [...])` (appends and deduplicates) or `statusMessages.replace(...)` from a module's ViewModel. For example, `KnowledgeWorkspaceViewModel` registers `'knowledge.bundling'` and displays `<app-status-ticker category="knowledge.bundling" [showControls]="false" />` whenever a bundle download or refresh is busy.
- **Shared component (`shell/src/app/shared/status-ticker/`):** `<app-status-ticker>` renders the active message, counter (`01 / 10`), a white-labelled Spartan `<hlm-progress>` bar, and optional **Pause / Resume** and **Next quip** controls. Pass `[progress]="0..100"` to drive the bar from a real operation percentage, or omit `[progress]` to show the automatic 5-second rotation cycle (respecting `prefers-reduced-motion`).

### Coming Soon module frames

Sidebar links that do not yet mount a dedicated screen render a white-labelled Coming Soon view inside `ModulePage` (`shell/src/app/module-page/module-page.html`), pairing the module's brand icon, title, and description with `<app-status-ticker category="waiting" />` and direct navigation buttons to active screens (such as Knowledge Base, Settings, and Home).

![Coming Soon view rendered for an upcoming sidebar module with the shared rotating status ticker and quick links](assets/shell-coming-soon.png)

## Portable desktop packaging

See [desktop/README.md](../desktop/README.md) for prerequisites and full CLI flags. Run `npm run build:portable` inside `desktop/` to assemble a zero-install folder and archive under `desktop/dist/portable/`:

- Embeds the compiled Angular production shell directly inside `dojo-desktop[.exe]` (no web loading, no `.NET` SPA hosting).
- Bundles the self-contained single-file `.NET 10` `dojo-host[.exe]` sidecar alongside `kata[.exe]`, `resources/`, and `portable.marker`.
- When `portable.marker` is present beside the executable, `dojo-desktop` stores `desktop-settings.json` and defaults its data folder to `./data/` (`workflows/shokunin.db`, `catalog/`, `context/`, `repos/`, plus `./data/workspaces/` for synced Claude bundles) and resolves relative paths configured in `/settings` from the portable folder.
