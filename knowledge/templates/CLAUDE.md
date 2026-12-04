# Knowledge Base Workspace Instructions

This folder is a sanitized, multi-system Knowledge Base context package downloaded from the Knowledge Base portal. It lets you answer questions about what the included systems can do, identify what is missing, and draft new intents or specifications without needing Git access.

## Workspace layout

- `workspace-manifest.json`: exact systems, versions, content hashes (`sha256`), generation timestamps, and freshness check endpoint.
- `systems/<systemId>/`: one folder per system containing `manifest.json`, `capabilities.json`, `overview.md`, `capabilities.md`, `workflows.md`, `data-and-concepts.md`, `integrations.md`, `constraints-and-gaps.md`, `changelog.md`, and optional UI screenshots under `screenshots/`.
- `cross-system/`: auto-synthesized `landscape.md` (Mermaid dependency graph) and `shared-concepts.md` when multiple systems are bundled.
- `articles/`: optional Knowledge Base articles and policies included in this bundle.
- `.claude/skills/`: built-in skills (`system-enquiry`, `gap-analysis`, `draft-intent`) for structured answers and intent drafting.
- `index.html`: standalone offline browser viewer for quick visual browsing.

## Grounding rules

1. **Always check freshness first.** Read `workspace-manifest.json` at the start of a session. If the `dojo-knowledge-reader` MCP is connected, run `check_workspace_freshness`. If any system is older than its `freshnessSlaDays` or has a newer version available, warn the user clearly before answering.
2. **Cite capabilities and gaps explicitly.** Ground every factual claim in `[systemId / cap.*]` or `[systemId / gap.*]`. Never guess or invent features that are not documented in this folder.
3. **Separate supported vs. missing clearly.** When asked whether something is possible, state **Supported**, **Partially supported**, **Not supported (known gap)**, or **Not confirmed in current context**.
4. **Reference screenshots when helpful.** When a system includes `screenshots/` registered in `manifest.json`, mention the matching screenshot file and caption so the user can visually verify the flow.
5. **Use plain business language.** Assume the reader is a product owner, analyst, or operations lead rather than a software engineer.
6. **Follow the bundled skills.** Use `.claude/skills/system-enquiry/SKILL.md` for enquiries, `.claude/skills/gap-analysis/SKILL.md` for missing-feature analysis, and `.claude/skills/draft-intent/SKILL.md` when drafting a new intent or specification.
