# Constraints and gaps: dojo

## Constraints

- **No domain data in the platform repository:** Business-specific context kits, policies, and audit records must live in team-owned repositories or configured catalog folders outside the Dojo platform repo.
- **Download-and-link for SharePoint / Teams:** Dojo does not push files directly via Microsoft Graph; teams share downloaded ZIPs, link SharePoint URLs, or point `/settings` at a OneDrive/SharePoint-synced folder.
- **Private repository release access:** When the GitHub repository is private, direct GitHub Release download URLs require GitHub authentication; public unauthenticated download links require making the repository public or mirroring the ZIP to SharePoint/Teams.

## Known gaps

| ID | Gap | Workaround |
|---|---|---|
| gap.native-federation-runtime | End-to-end Native Federation remote mounting: Schema v2 remote descriptors and contract packages are built, but live @angular-architects/native-federation remote loading is not yet wired into a deployed external module. | Develop and test modules against @satish-krishna/dojo-module-harness or mount first-party workspaces via lazy @defer routes. |
| gap.persistent-gate-store | Persistent database backing for Gate, audit log, and Knowledge Base: Gate submissions, audit entries, and runtime-approved Knowledge Base drafts are currently stored in memory inside Dojo.Host. | Persist system context kits as versioned files in a local or synced catalog folder configured via Host__Knowledge__CatalogPath or /settings. |
| gap.headless-runner | Headless agent runner service and live Runs / Workflows / Code / Catalog screens: The headless runner that spawns isolated agent sessions per unit of work and the dedicated Gate, Runs, Code, Workflows, and Agent Catalog UI screens are not built yet (they render Coming Soon frames). | Run producer and consumer Claude skills locally with Claude Desktop or Claude Code against exported Knowledge Base workspaces. |
| gap.sharepoint-write-sync | Automated Microsoft Graph write sync to SharePoint / Teams: Dojo intentionally uses download-and-link for SharePoint and Teams rather than writing files via Microsoft Graph APIs. | Download a workspace ZIP (or point /settings at a OneDrive/SharePoint-synced folder) and link the shared folder URL in the system manifest. |

## Known oddities

None.
