# Dojo Platform — Integrations

- **Claude Desktop & Claude Code (outbound):** Exports self-contained workspace folders containing `CLAUDE.md`, `.claude/skills/` (`system-enquiry`, `gap-analysis`, `draft-intent`), Markdown docs, UI screenshots, and an offline `index.html` viewer, plus optional zero-dependency stdio MCP servers (`knowledge-publisher-mcp.mjs`, `knowledge-reader-mcp.mjs`).
- **GitHub Releases (outbound):** Automated release workflows package `dojo-knowledge-workspace.zip` (with `.sha256` checksum) and native/portable desktop distributions on `v*` tags. Note that unauthenticated `releases/latest/download/` links require the repository to be public; on a private repository, users either sign in to GitHub, download from the bundled desktop sidecar, or access a copy uploaded to SharePoint/Teams.
- **Keycloak OIDC (inbound):** Server-side BFF authentication seam exposing `/api/auth/me` so named human approvers are verified without exposing OAuth client secrets to the browser.
- **External module backends (via YARP):** `Dojo.Host` proxies `/api/modules/{id}/*` to registered module backends and delivers HMAC-SHA256 signed post-approval effect callbacks.
