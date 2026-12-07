# Workflows: dojo

## Platform architecture

```mermaid
flowchart LR
    UI["Angular 22 Shell<br/>(Web or Tauri Desktop)"] -->|"HTTP / IPC"| HOST[".NET 10 Dojo.Host<br/>(BFF + YARP + Gate)"]
    HOST -->|"OIDC"| KC["Keycloak Identity"]
    HOST -->|"KB Providers"| DIST["GitHub / Confluence /<br/>Shared Folder"]
    HOST -->|"Sync ZIP"| CLAUDE["Local Claude Workspace<br/>(CLAUDE.md + Skills)"]
```

## 1. Non-technical system enquiry and intent drafting

```mermaid
sequenceDiagram
    Engineer->>PublisherMCP: Extract and sanitize system kit
    PublisherMCP->>DojoGate: Submit kit draft (SHA-256)
    Approver->>DojoGate: Human sign-off
    DojoGate->>KnowledgeBase: Publish version and emit SSE
    Stakeholder->>KnowledgeBase: Browse docs and Mermaid diagrams
    Stakeholder->>ClaudeCode: Sync workspace and draft intent
```

1. Open the **Knowledge base** module (`/knowledge`) in the web console or portable desktop app.
2. Browse one or more registered systems, read Markdown docs & Mermaid diagrams in-app, inspect capabilities, known gaps, and UI screenshots, or search across systems.
3. Click **Download Claude bundle** (in desktop mode this extracts straight into the configured local workspace folder; in web mode it downloads a ZIP archive).
4. Open that folder in **Claude Desktop** or **Claude Code** and ask what is supported, what is missing, or ask Claude to draft a new intent/spec grounded in the system's verified context.

## 2. Keeping local context fresh

1. When an engineer publishes a newer version of a system kit (through secret scanning and human Gate approval), the Knowledge Base highlights an update banner for users holding older snapshots.
2. Open **Check local folder** (or run the optional Reader MCP) to compare `workspace-manifest.json` against the latest approved versions and re-download only when outdated.

## 3. Configuring a portable desktop build

1. Extract the portable archive (`dojo-desktop-portable-<rid>.zip` or `.tar.gz`) anywhere without administrator privileges.
2. Launch `dojo-desktop` and click the top-bar **Settings** gear icon (`/settings`).
3. Leave **Sidecar / Host URL** blank to run completely offline with the bundled `.NET 10` sidecar, or enter a shared host URL and click **Test connection** before clicking **Save & apply**.
4. Optionally point **Knowledge Base catalog folder** at a OneDrive/SharePoint-synced directory containing `systems/` and `articles/`.
