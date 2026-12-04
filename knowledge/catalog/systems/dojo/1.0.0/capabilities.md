# Dojo Platform — Capabilities

## Supported capabilities

- **White-labelled console shell (`cap.dojo.white-label-shell`):** Switch brands and flavors (engineering vs. domain) purely through `brand.json` and `modules.json` without recompiling.
- **`.NET 10` host and human-only Gate (`cap.dojo.host-gate-bff`):** Validates brands on startup, enforces human-only approval on Gate submissions, proxies module APIs via YARP, and relays SSE events to connected clients.
- **Multi-system Knowledge Base (`cap.dojo.knowledge-base`):** Registers multiple systems and KB articles, auto-synthesizes cross-system landscapes and shared concepts, detects outdated local workspaces via SHA-256 manifests, and exports portable Claude-ready ZIP bundles with offline `index.html` viewers.
- **Tauri v2 desktop and portable packaging (`cap.dojo.desktop-portable`):** Ships native installers or a zero-install portable folder (`dojo-desktop[.exe]` + self-contained `dojo-host[.exe]` + `portable.marker`) with direct local folder sync for Claude Desktop and Claude Code.
- **Runtime Settings screen (`cap.dojo.runtime-settings`):** Lets users configure an optional external host/sidecar URL, test `/healthz` connectivity, set the local Claude workspace sync folder, and point the local sidecar at a local or SharePoint/OneDrive-synced catalog directory.
- **Shared status messages and Coming Soon views (`cap.dojo.shared-status-messages`):** Exposes `DOJO_STATUS_MESSAGES` in `@satish-krishna/dojo-shell-contract` and the reusable `<app-status-ticker>` component so modules can register custom rotating progress messages and unbuilt sidebar links render friendly Coming Soon pages.
- **OpenTelemetry User Activity (`cap.dojo.user-activity-otel`):** Records structured in-session actions, results, and failures across modules on `/activity` with severity and category filtering.
