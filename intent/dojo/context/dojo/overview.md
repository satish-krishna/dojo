---
system: dojo
repository: dojo
source_commit: b06691e30eca1864363c5f8d92793df916a202c1
date: 2026-12-07
name: Dojo Platform
owner: Dojo Core Platform Team
domain: Gated Agent Network
tags: [platform, white-label, gate, knowledge-base, desktop, claude]
freshness_sla_days: 30
distribution:
  type: github-release
  baseLocation: https://github.com/satish-krishna/dojo
  assetName: dojo-knowledge-workspace.zip
  pointerAsset: dojo-latest.json
  channel: latest
  browseUrl: https://github.com/satish-krishna/dojo/releases/latest
---

# Context: dojo

## Purpose

Dojo is a white-labelled gated agent network where AI agents perform structured work and named humans approve every consequential decision before it takes effect.

Real business domain data (team policies, production catalog entries, workflow definitions and audit records) lives in the repositories and stores of each business team, never in the Dojo repository.

## Contents

- [Rules](rules.md): the rules Dojo enforces, numbered, each with its provenance.
- [Capabilities](capabilities.md): what users and operators can do today.
- [Domain terms](data-and-concepts.md): Dojo's words, and the identifiers other systems share.
- [Integrations](integrations.md): the systems Dojo talks to.
- [Gaps and oddities](constraints-and-gaps.md): what Dojo cannot do yet, its constraints, and its oddities.
- [Workflows](workflows.md): the architecture and the main journeys, in Mermaid.
