---
name: knowledge-diff
description: Compare a newly extracted Knowledge Base context snapshot against the previously approved version and generate a plain-English changelog and structured capability diff.
---

# Knowledge Diff

Use this skill after running `knowledge-extract` on a system that already has a published version in the Knowledge Base.

## Procedure

1. **Fetch the baseline.** Call `get_published_kit(systemId)` via `dojo-knowledge-publisher` MCP to retrieve the latest approved `manifest.json`, `capabilities.json`, and `changelog.md`.
2. **Compute deterministic diff.** Compare the baseline `capabilities.json` against the new draft `capabilities.json` (or run `node knowledge/mcp/kit-engine.mjs diff <oldDir> <newDir>`):
   - Added capabilities (`cap.*` present only in new version).
   - Changed capabilities (status, summary, rules, or limits changed).
   - Removed or deprecated capabilities.
   - Closed gaps (`gap.*` present in baseline and resolved in new version) and newly documented gaps.
   - New or modified integrations and screenshots.
3. **Prepend a plain-English entry to `changelog.md`.** Write for non-technical product and operations readers: lead with what users can now do, what limits changed, and which gaps closed. Keep the prior changelog entries intact below the new heading.
4. **Choose the semantic version bump:**
   - Bump **major** if a capability was removed or a core workflow boundary changed incompatibly.
   - Bump **minor** if new capabilities were added, gaps were closed, or new screenshots/integrations were added.
   - Bump **patch** for wording clarifications, updated limits, or refreshed screenshots without capability additions.
