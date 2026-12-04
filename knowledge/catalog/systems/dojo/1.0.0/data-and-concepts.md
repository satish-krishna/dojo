# Dojo Platform — Data & Shared Concepts

- **Brand Bundle (`deployments/<name>/brand.json`):** Declarative JSON defining product name, short name, tagline, terminology (`gate`, `run`, `approver`, `flavor`), light/dark WCAG AA color palettes, fonts, logos, and per-module labels and icons.
- **Module List (`deployments/<name>/modules.json`):** Declares which kebab-case module slugs appear in the `daily` and `setup` sidebar groups and optional external remote descriptors (`schemaVersion: 2`).
- **Shell Contract (`@satish-krishna/dojo-shell-contract`):** Six versioned Angular DI tokens (`DOJO_AUTH`, `DOJO_NAV`, `DOJO_BRAND`, `DOJO_EVENT_BUS`, `DOJO_GATED_SAVE`, `DOJO_STATUS_MESSAGES`) that isolate modules from shell internals.
- **Gate Submission (`gateItemId`):** A proposed mutation carrying `draftRef`, `draftHash`, `action`, and human-readable `preview` that only executes after a named human approves.
- **System Context Kit (`systems/<systemId>/<version>/`):** Versioned folder containing `manifest.json`, `capabilities.json`, seven plain-language Markdown files, and optional UI screenshots.
- **Workspace Manifest (`workspace-manifest.json`):** Machine-readable inventory of included system versions and SHA-256 hashes bundled into every downloaded Claude workspace for freshness checks.
