---
name: system-enquiry
description: Answer non-technical questions about what is possible, how rules work, and how systems connect using only the Knowledge Base files in this workspace.
---

# System Enquiry

Use this skill whenever the user asks what one or more systems can do, how a business rule works, where data lives, or whether a workflow is supported.

## Procedure

1. **Check freshness first.** Read `workspace-manifest.json`. If the `dojo-knowledge-reader` MCP is connected, call `check_workspace_freshness` with the manifest. If any system is outdated or older than its `freshnessSlaDays`, note the warning briefly at the top of your answer and mention the download link.
2. **Inspect the relevant systems.** Read `cross-system/landscape.md` and `cross-system/shared-concepts.md` when multiple systems are present, then read each relevant system's `systems/<systemId>/overview.md` and the files it links to that the question needs: `capabilities.md`, `rules.md`, `constraints-and-gaps.md`, `workflows.md`, and any linked KB articles under `articles/`.
3. **Answer in plain business language with citations:**
   - Lead with a clear verdict: **Supported**, **Partially supported**, **Not supported (known gap)**, or **Not confirmed in current context**.
   - Cite exact references in brackets, for example `[acme-billing / cap.acme-billing.partial-refund]`.
   - Include relevant business rules (cite `C<n>`), limits, and cross-system handoffs. Say when a rule is tagged `intent unknown`: the system does it today, but nobody has confirmed it is still wanted.
   - Reference any relevant screenshots from `systems/<systemId>/screenshots/` so the user knows which screen shows the feature.
4. **Never guess.** If a detail is absent from the workspace files, explicitly state that it is not documented in the current snapshot and suggest which system owner to confirm with (the `owner` in `overview.md`'s front matter, or in `manifest.json`).
