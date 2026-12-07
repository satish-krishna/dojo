# Integrations: dojo

## Integrations

| System | Direction | Mechanism | Shared identifiers | Purpose |
|---|---|---|---|---|
| claude-local | outbound | Portable workspace ZIP + optional stdio MCP servers | System ID, Workspace Manifest | Exports CLAUDE.md, consumer skills, markdown context, and UI screenshots so Claude Desktop or Claude Code can answer system questions and draft new intents locally without Git access. |
| github-releases | outbound | GitHub Actions release asset (ZIP + SHA-256) | System ID, Semantic Version | Publishes validated dojo-knowledge-workspace.zip archives and desktop installers/portable bundles on release tags. |
| keycloak-oidc | inbound | OIDC BFF cookie session (/api/auth/me) | User Subject | Authenticates named human approvers and surfaces non-authoritative identity claims to the shell while keeping token exchange server-side. |
| module-backends | outbound | HTTP reverse proxy (`/api/modules/{id}/*`) and signed callbacks | Module ID | Proxies module APIs to registered module backends and delivers HMAC-SHA256 signed post-approval effect callbacks. |
