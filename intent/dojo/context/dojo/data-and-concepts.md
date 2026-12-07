# Domain terms: dojo

## Domain terms

| Term | Identifier | Meaning |
|---|---|---|
| Brand Bundle | `deployments/<name>/brand.json` | Startup configuration file defining product name, terminology, light/dark WCAG AA palettes, typography, logo, and module metadata without changing application code. |
| Shell Contract | `@satish-krishna/dojo-shell-contract` | Versioned Angular DI tokens (DOJO_AUTH, DOJO_NAV, DOJO_BRAND, DOJO_EVENT_BUS, DOJO_GATED_SAVE, DOJO_STATUS_MESSAGES) forming the sole runtime seam between the shell and modules. |
| Gate Submission | `gateItemId` | A proposed change (draftRef + draftHash + preview) awaiting automatic checks and a named human decision before side effects execute. |
| System Context Kit | `systems/<systemId>/<version>/` | Versioned, secret-scanned bundle of plain-language Markdown, capabilities.json, manifest.json, and UI screenshots describing what a system can and cannot do. |
| Workspace Manifest | `workspace-manifest.json` | Inventory of system IDs, versions, and SHA-256 hashes inside a downloaded Claude workspace used to detect when newer approved context is available. |
