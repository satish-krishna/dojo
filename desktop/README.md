# Dojo Desktop (Tauri v2 + .NET 10 Sidecar)

This directory packages the white-labelled Angular `shell/` (including the multi-system **Knowledge Base** module and the `/settings` screen) as a lightweight native desktop application using **Tauri v2**, bundled with a self-contained single-file **`.NET 10` `Dojo.Host` sidecar**.

## Architecture

```mermaid
flowchart LR
    UI["Angular 22 Shell (embedded in Tauri binary)"] --> IPC["jig IpcTransport (src/app/transport/ipc.transport.ts)"]
    IPC --> RUST["Tauri v2 Rust Core (src-tauri/)"]
    RUST -- "Loopback HTTP on 127.0.0.1:<ephemeral> or external Host URL" --> SIDECAR[".NET 10 Dojo.Host Sidecar (externalBin)"]
    RUST -- "Direct ZIP extract & manifest check" --> FOLDER["Local Claude Workspace (Documents/KnowledgeBase or ./data/workspaces)"]
    RUST -- "Persisted JSON settings" --> CFG["desktop-settings.json (app config dir or ./data/ in portable mode)"]
    FOLDER --> CLAUDE["Claude Desktop / Claude Code"]
```

- **Local embedded Angular UI:** Tauri compiles `shell/dist/shell/browser` directly into the `dojo-desktop` executable and serves it to the OS WebView over Tauri's internal asset protocol—nothing is fetched from the web and the sidecar does not serve the SPA.
- **One backend implementation:** Every `jig` command in `shell/src/app/contracts/registry.ts` (`deployment_brand`, `deployment_modules`, `auth_me`, `gate_*`, `catalog_*`, `agent_runs_*`, `repo_changes_*`, `knowledge_*`, and `sidecar_fetch` for the workflow modules' engine calls) forwards over loopback HTTP to the bundled `.NET 10` `Dojo.Host` sidecar (or to a user-configured external host URL)—never duplicating `.NET` business logic in Rust.
- **Settings screen (`/settings`):** Click the gear icon in the shell top bar to choose where Dojo's **Data folder** lives (`Host__DataPath`), configure an optional external **Sidecar / Host URL** (leave blank to run the bundled local `.NET 10` sidecar), set the **Knowledge Base workspace export folder**, and pick an AI assistant launcher. Changes are persisted to `desktop-settings.json` and applied live without restarting the desktop app.
- **The person at the window decides:** each launch makes a new secret, hands it to the bundled sidecar over standard input, and attaches it to every request forwarded from the window. Only requests with it may decide Gate items, clone repositories, or steer Hoshin runs; any other local caller (an agent on the same machine) may read and propose. See [../docs/gate.md](../docs/gate.md#who-may-decide).
- **Unified data folder:** under the user-chosen data folder (defaulting to the app config directory or `./data/` in portable mode), the bundled sidecar stores `workflows/shokunin.db` (SQLite), `catalog/` (one subfolder per agent, see [../docs/catalog.md](../docs/catalog.md)), `context/` (one cloned/cached subfolder per Knowledge Base source + `kb-registry.json`), and `repos/` (cloned Git repositories for Hoshin SDLC changes, see [../docs/changes.md](../docs/changes.md)).
- **Native local folder sync:** Desktop-only IPC commands (`knowledge_sync_workspace`, `knowledge_check_local_dir`, `knowledge_open_folder`) extract multi-system Knowledge Base ZIPs directly into the configured workspace export folder (default `~/Documents/KnowledgeBase/<workspace>/`, or `./data/workspaces/<workspace>/` in portable mode) so non-technical users can open Claude Desktop or Claude Code on that folder with zero manual unzipping.
- **White-labelled packaging:** Pass `--brand <deployment-name>` to `scripts/prepare-sidecar.mjs` or `scripts/package-portable.mjs` (for example `dojo` or `support-example`) to stage that brand bundle into `resources/deployment/` without modifying any code.

## Prerequisites

- **All platforms:** Node.js 22+, `.NET 10` SDK, Rust stable (`rustc` / `cargo`).
- **Windows (primary target):** Visual Studio C++ Build Tools (Edge WebView2 is preinstalled on Windows 10/11).
- **macOS (optional):** Xcode Command Line Tools.
- **Linux:** `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `pkg-config`.

## Build a portable version (no installer, no admin rights)

The portable build script automatically installs missing npm dependencies in `shell/` and `desktop/`, compiles the Angular production shell, publishes the self-contained `.NET 10` sidecar, compiles the Tauri binary with `--no-bundle`, assembles a self-contained folder with `portable.marker`, and creates a ready-to-share archive (`.zip` on Windows, `.tar.gz` on Linux/macOS) plus a `.sha256` checksum.

```bash
# Recommended: run from the repository root (auto-installs shell/ and desktop/ dependencies)
npm run build:portable

# Build a white-labelled portable package without sample fixtures (production-ready)
npm run build:portable -- --brand support-example --skip-samples

# Fast unoptimized portable smoke build during local development
npm run build:portable -- --debug

# Optional flags: --rid <win-x64|win-arm64|osx-arm64|osx-x64|linux-x64|linux-arm64> --out <dir> --skip-frontend --skip-sidecar
```

You can also run `npm run build:portable` directly from `desktop/`; `scripts/package-portable.mjs` installs any missing `shell/` or `desktop/` dependencies automatically.

Outputs are written under `desktop/dist/portable/`:

- `<brand>-desktop-portable-<rid>/dojo-desktop[.exe]`: native Tauri executable embedding the Angular production build.
- `<brand>-desktop-portable-<rid>/dojo-host[.exe]`: self-contained `.NET 10` single-file sidecar (no system `.NET` runtime required).
- `<brand>-desktop-portable-<rid>/resources/`: active brand bundle (`deployment/`), preview brands (`deployments/`), and Knowledge Base templates/skills (`knowledge/`).
- `<brand>-desktop-portable-<rid>/portable.marker`: tells `dojo-desktop` to store settings in `./data/desktop-settings.json`, extract synced Claude workspaces into `./data/workspaces/` by default, and resolve relative paths configured in `/settings` from the portable folder.
- `<brand>-desktop-portable-<rid>.zip` (Windows) or `.tar.gz` (Linux/macOS) alongside its `.sha256` checksum file.

To run the portable package on a target machine, extract the archive anywhere (such as a user folder, shared drive copy, or USB drive) and launch `dojo-desktop.exe` (Windows) or `./dojo-desktop` (Linux/macOS). Open `/settings` from the top bar gear icon to point at a shared `Dojo.Host` URL or a local/SharePoint-synced Knowledge Base folder.

## Build OS installers locally

```bash
cd desktop
npm install

# Build the Angular shell + publish the self-contained .NET 10 sidecar for your OS + bundle Tauri installers
npm run build

# Package installers under a different brand bundle (for example support-example) without code changes
node scripts/prepare-sidecar.mjs --brand support-example
npx tauri build

# Run Rust unit tests for sidecar lifecycle, settings persistence, portable path resolution, and zip-slip protection
npm run test:rust
```

## Installer outputs

- **Windows:** `src-tauri/target/release/bundle/msi/*.msi` and `src-tauri/target/release/bundle/nsis/*-setup.exe`
- **macOS:** `src-tauri/target/release/bundle/dmg/*.dmg` and `src-tauri/target/release/bundle/macos/*.app`
- **Linux:** `src-tauri/target/release/bundle/deb/*.deb` and `src-tauri/target/release/bundle/appimage/*.AppImage`

## GitHub Actions packaging

`.github/workflows/desktop.yml` builds both native installers and portable archives (with `.sha256` checksums) for Windows (`win-x64`), macOS (`osx-arm64`), and Linux (`linux-x64`) with their matching self-contained `.NET 10` sidecars on manual `workflow_dispatch` (accepting a `brand` input) and on `v*` release tags.
