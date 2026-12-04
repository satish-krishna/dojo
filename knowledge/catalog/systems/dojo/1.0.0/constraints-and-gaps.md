# Dojo Platform — Constraints & Known Gaps

## Current constraints

- **No domain data in the platform repository:** Business-specific context kits, policies, and audit records must live in team-owned repositories or configured catalog folders outside the Dojo platform repo.
- **Download-and-link for SharePoint / Teams:** Dojo does not push files directly via Microsoft Graph; teams share downloaded ZIPs, link SharePoint URLs, or point `/settings` at a OneDrive/SharePoint-synced folder.
- **Private repository release access:** When the GitHub repository is private, direct GitHub Release download URLs require GitHub authentication; public unauthenticated download links require making the repository public or mirroring the ZIP to SharePoint/Teams.

## Known gaps (candidates for future intents)

- **Native Federation remote mounting (`gap.dojo.native-federation-runtime`):** Contract packages and `schemaVersion: 2` descriptors exist, while runtime `@angular-architects/native-federation` remote bundling is still pending.
- **Persistent Gate and Knowledge Base store (`gap.dojo.persistent-gate-store`):** Runtime Gate items, audit logs, and newly approved drafts are held in memory in `Dojo.Host` today; file-backed kits persist via `Host__Knowledge__CatalogPath`.
- **Headless runner and remaining module screens (`gap.dojo.headless-runner`):** The headless agent runner service and dedicated UI screens for Gate, Runs, Code, Workflows, and Agent Catalog are upcoming (currently displaying white-labelled Coming Soon frames).
- **Automated SharePoint write sync (`gap.dojo.sharepoint-write-sync`):** Not implemented by design; use download-and-link or synced local folders.
