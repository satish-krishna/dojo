---
name: gap-analysis
description: Compare a desired business outcome against all bundled systems in the Knowledge Base workspace and identify what exists, what is missing, and which systems are affected.
---

# Gap Analysis

Use this skill when the user wants to know what is missing to achieve a new business goal, workflow, or customer experience across one or more systems.

## Procedure

1. **Read `workspace-manifest.json` and `cross-system/landscape.md`** (if present) to understand every system in scope and check freshness.
2. **Decompose the user's goal** into concrete business steps, actors, data needed, and rules.
3. **Map each step against `systems/*/capabilities.md`, `rules.md` and `constraints-and-gaps.md`:**
   - **Already supported:** cite `[systemId / cap.*]` and note any existing limits or rules.
   - **Partially supported / constrained:** cite the existing capability and the exact rule or limit that blocks the goal.
   - **Missing (known or newly identified gap):** cite `[systemId / gap.*]` if already listed, or mark as **New gap** and identify the most likely owning system(s).
4. **Present a structured summary table** with columns: `Step`, `System(s)`, `Status`, `Existing capability / gap`, and `Notes`.
5. **Hand over the findings:** a change is started in the owning system's repository, with its engineer, through the hoshin `intent` skill. Offer the summary table, with its citations, as the product owner's input to that intent.
