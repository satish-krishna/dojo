# Dojo Platform — Overview

Dojo is a white-labelled gated agent network where AI agents perform structured work and named humans approve every consequential decision before it takes effect.

## Platform architecture

```mermaid
flowchart LR
    UI["Angular 22 Shell<br/>(Web or Tauri Desktop)"] -->|"HTTP / IPC"| HOST[".NET 10 Dojo.Host<br/>(BFF + YARP + Gate)"]
    HOST -->|"OIDC"| KC["Keycloak Identity"]
    HOST -->|"KB Providers"| DIST["GitHub / Confluence /<br/>Shared Folder"]
    HOST -->|"Sync ZIP"| CLAUDE["Local Claude Workspace<br/>(CLAUDE.md + Skills)"]
```

## What Dojo delivers today

- **White-labelled Angular 22 console shell (`shell/`):** One compiled build serves any brand name, palette, typography, logo, icons, and module set from startup JSON bundles validated against WCAG AA contrast floors.
- **`.NET 10` Dojo host (`host/`):** Provides fail-fast startup brand validation, Keycloak OIDC BFF identity (`/api/auth/me`), YARP dynamic module proxying (`/api/modules/{id}/*`), SSE realtime event relay (`/api/events`), human-only Gate approvals, and the multi-system Knowledge Base API.
- **Multi-system Knowledge Base (`knowledge/`):** Lets engineers extract plain-language system context kits (including UI screenshots and Mermaid diagrams) and lets non-technical users browse multiple systems in-app, check freshness, and download portable Claude Desktop / Claude Code workspaces with zero Git access.
- **Tauri v2 desktop & portable wrapper (`desktop/`):** Embeds the Angular UI locally inside a native executable alongside a self-contained `.NET 10` sidecar, with live `/settings` configuration and zero-install portable packaging.

## What stays out of the Dojo repository

Real business domain data—team policies, production catalog entries, workflow definitions, and audit records—lives in the repositories and stores owned by each business team, never inside the Dojo platform repository.
