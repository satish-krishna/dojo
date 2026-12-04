---
name: draft-intent
description: Draft a structured Intent and initial Specification grounded in the exact system versions, capabilities, and gaps in this Knowledge Base workspace.
---

# Draft Intent

Use this skill when the user is ready to create a new Intent or Specification based on what they learned from the Knowledge Base workspace.

## Procedure

1. **Verify context freshness.** Read `workspace-manifest.json` (and call `check_workspace_freshness` if `dojo-knowledge-reader` MCP is available). Record the exact `systemId` and `version` of every referenced system.
2. **Clarify only what is missing.** Ask at most 3 concise business questions if the user has not yet specified: who benefits, the desired business outcome/acceptance criteria, and any deadline or compliance constraint.
3. **Produce a structured Intent Markdown document** with YAML frontmatter so it can be uploaded or submitted directly to the Knowledge Base / Gate:

```markdown
---
kind: intent
title: "<Concise business title>"
targetSystems:
  - systemId: "<system-id>"
    kitVersion: "<x.y.z>"
existingCapabilities:
  - "<cap.system.id>"
identifiedGaps:
  - "<gap.system.id or new-gap-slug>"
---

# <Title>

## Business problem

## Desired outcome

## Grounding in current systems

## What is missing (gaps and required changes)

## Acceptance criteria

## Open questions for system owners
```

4. **Optional direct submission:** If the `dojo-knowledge-reader` MCP is connected and the user asks to send the draft for review, call `submit_intent_draft` and return the confirmation reference. Never claim an intent is approved; approval always happens by a named person at the Gate.
