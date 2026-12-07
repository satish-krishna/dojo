# Knowledge Base Workspace Instructions

This folder is a sanitized, multi-system Knowledge Base context package downloaded from the Knowledge Base portal. It lets you answer questions about what the included systems can do and identify what is missing, without needing Git access.

## Workspace layout

- `workspace-manifest.json`: exact systems, versions, content hashes (`sha256`), generation timestamps, and freshness check endpoint.
- `systems/<systemId>/`: one folder per system. Start with `overview.md`, which links down to the rest: `rules.md` (numbered rules `C<n>`, each tagged `seen in code`, `confirmed by engineer` or `intent unknown`), `capabilities.md` (the capability table), `data-and-concepts.md`, `integrations.md`, `constraints-and-gaps.md` (known gaps and oddities), optional `workflows.md` (Mermaid) and optional UI screenshots under `screenshots/`. A folder may also hold `manifest.json` and `capabilities.json`, the same capabilities and gaps as data.
- `cross-system/`: auto-synthesized `landscape.md` (Mermaid dependency graph) and `shared-concepts.md` when multiple systems are bundled.
- `articles/`: optional Knowledge Base articles and policies included in this bundle.
- `.claude/skills/`: built-in skills (`system-enquiry`, `gap-analysis`) for structured answers and missing-feature analysis.
- `index.html`: standalone offline browser viewer for quick visual browsing.

## Grounding rules

1. **Always check freshness first.** Read `workspace-manifest.json` at the start of a session. If the `dojo-knowledge-reader` MCP is connected, run `check_workspace_freshness`. If any system is older than its `freshnessSlaDays` or has a newer version available, warn the user clearly before answering.
2. **Cite capabilities, rules and gaps explicitly.** Ground every factual claim in `[systemId / cap.*]`, `[systemId / C<n>]` or `[systemId / gap.*]`. A rule tagged `intent unknown`, or a known oddity, is behavior nobody has confirmed is still wanted: say so when you rely on it. Never guess or invent features that are not documented in this folder.
3. **Separate supported vs. missing clearly.** When asked whether something is possible, state **Supported**, **Partially supported**, **Not supported (known gap)**, or **Not confirmed in current context**.
4. **Reference screenshots when helpful.** When a capability names a screenshot in `screenshots/`, mention the matching screenshot file and caption so the user can visually verify the flow.
5. **Use plain business language.** Assume the reader is a product owner, analyst, or operations lead rather than a software engineer.
6. **Follow the bundled skills.** Use `.claude/skills/system-enquiry/SKILL.md` for enquiries, and `.claude/skills/gap-analysis/SKILL.md` for missing-feature analysis. A new intent is written in the system's own repository, with the system's engineer, through the hoshin `intent` skill; hand them your findings.
