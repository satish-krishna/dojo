# Dojo Desktop (Tauri v2 + .NET 10 Sidecar)

This directory packages the white-labelled Angular `shell/` (including the multi-system **Knowledge Base** module) as a lightweight native desktop application using **Tauri v2**, bundled with a self-contained single-file **`.NET 10` `Dojo.Host` sidecar**.

## Architecture

```mermaid
flowchart LR
    UI["Angular 22 Shell (shell/dist/shell/browser)"] --> IPC["jig IpcTransport (src/app/transport/ipc.transport.ts)"]
    IPC --> RUST["Tauri v2 Rust Core (src-tauri/)"]
    RUST -- "Loopback HTTP on 127.0.0.1:<ephemeral>" --> SIDECAR[".NET 10 Dojo.Host Sidecar (externalBin)"]
    RUST -- "Direct ZIP extract & manifest check" --> FOLDER["Local Claude Workspace (Documents/KnowledgeBase/<name>)"]
    FOLDER --> CLAUDE["Claude Desktop / Claude Code"]
```

- **One backend implementation:** Every `jig` command in `shell/src/app/contracts/registry.ts` (`deployment_brand`, `deployment_modules`, `auth_me`, `gate_submit`, `knowledge_*`) forwards over loopback HTTP to the bundled `.NET 10` `Dojo.Host` sidecar—never duplicating `.NET` business logic in Rust.
- **Native local folder sync:** Desktop-only IPC commands (`knowledge_sync_workspace`, `knowledge_check_local_dir`, `knowledge_open_folder`) extract multi-system Knowledge Base ZIPs directly into `~/Documents/KnowledgeBase/<workspace>/` (with `CLAUDE.md`, `.claude/skills/`, `workspace-manifest.json`, `systems/`, `cross-system/`, `screenshots/`, and offline `index.html`) so non-technical users can open Claude Desktop or Claude Code on that folder with zero manual unzipping.
- **White-labelled packaging:** Pass `--brand <deployment-name>` to `scripts/prepare-sidecar.mjs` (for example `dojo` or `support-example`) to stage that brand bundle into `src-tauri/resources/deployment/` without modifying any code.

## Prerequisites

- **All platforms:** Node.js 22+, `.NET 10` SDK, Rust stable (`rustc` / `cargo`).
- **Windows (primary target):** Visual Studio C++ Build Tools (Edge WebView2 is preinstalled on Windows 10/11).
- **macOS (optional):** Xcode Command Line Tools.
- **Linux:** `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libssl-dev`, `pkg-config`.

## Build and package locally

```bash
cd desktop
npm install

# Build the Angular shell + publish the self-contained .NET 10 sidecar for your OS + bundle Tauri installers
npm run build

# Package under a different brand bundle (for example support-example) without code changes
node scripts/prepare-sidecar.mjs --brand support-example
npx tauri build

# Run Rust unit tests for sidecar lifecycle, deployment path validation, and zip-slip protection
npm run test:rust
```

## Outputs

- **Windows:** `src-tauri/target/release/bundle/msi/*.msi` and `src-tauri/target/release/bundle/nsis/*-setup.exe`
- **macOS:** `src-tauri/target/release/bundle/dmg/*.dmg` and `src-tauri/target/release/bundle/macos/*.app`
- **Linux:** `src-tauri/target/release/bundle/deb/*.deb` and `src-tauri/target/release/bundle/appimage/*.AppImage`

## GitHub Actions packaging

`.github/workflows/desktop.yml` builds native Windows (`win-x64`), macOS (`osx-arm64`), and Linux (`linux-x64`) bundles with their matching self-contained `.NET 10` sidecars on manual `workflow_dispatch` (accepting a `brand` input) and on `v*` release tags.
