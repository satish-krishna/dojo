---
name: knowledge-extract
description: Extract a sanitized, business-readable Knowledge Base context package (including UI screenshots) from an application repository for non-technical users and Claude sessions.
---

# Knowledge Extract

Use this skill inside any application repository to build a standardized Knowledge Base context package under `.knowledge-out/<systemId>/`. The output explains what the application can and cannot do in plain business language so non-technical users can browse it in the Knowledge Base UI and query it from Claude Desktop or Claude Code without Git access.

## Inputs to confirm first

- `systemId`: kebab-case identifier (for example `billing-core` or `claims-portal`).
- `version`: semantic version for this snapshot (for example `1.0.0`, or bump minor/patch relative to `get_published_kit(systemId)` from the Publisher MCP).
- `owner`: owning team or lead name.
- `distribution` (optional): distribution provider metadata (`type`: `github-release` | `confluence-attachment` | `shared-folder` | `sharepoint-link` | `http-index`, `baseLocation`, optional `assetName`, `pointerAsset`, `pageId`, `browseUrl`, and `authProfileRef` — never raw tokens).
- `sharePointUrl` (optional): SharePoint or Teams folder link (shorthand for `sharepoint-link` distribution).
- `appUrl` (optional): local or staging UI URL to capture clean, redacted UI screenshots.

## Extraction procedure

1. **Discover capabilities from source of truth.** Read API routes, OpenAPI/AsyncAPI specs, domain models, validation rules, feature flags, workflow state machines, integration adapters, ADRs, and READMEs. Focus on externally observable business behavior rather than internal classes.
2. **Write `manifest.json`.** Populate `schemaVersion: 1`, `systemId`, `name`, `version`, `owner`, `domain`, `summary`, `tags`, `sourceCommit` (from `git rev-parse --short HEAD`), `generatedAt` (UTC ISO-8601), `freshnessSlaDays` (default `30`), optional `distribution` (and/or `sharePointUrl`), and `screenshots`.
3. **Write `capabilities.json`.** Follow `knowledge/schemas/capabilities.schema.json` strictly. For every real capability include `id` (`cap.<systemId>.<slug>`), `name`, `domain`, `status` (`supported`, `beta`, `partial`, `deprecated`), `summary`, `actors`, `rules`, `limits`, `relatedSystems`, `sharedConcepts`, and `screenshotIds`. Also record explicit `knownGaps` (`gap.<systemId>.<slug>`), `integrations` (with `targetSystemId`, `direction`, `mechanism`, `sharedIdentifiers`, `summary`), and `concepts` (glossary terms with `name`, `identifier`, `definition`).
4. **Write plain-English Markdown files:**
   - `overview.md`: purpose, primary users, explicit in-scope responsibilities, and explicit out-of-scope boundaries.
   - `capabilities.md`: readable narrative organized by domain matching `capabilities.json`.
   - `workflows.md`: key user journeys and lifecycle flows using Mermaid diagrams (never ASCII art).
   - `data-and-concepts.md`: business glossary, entity states, and shared identifiers.
   - `integrations.md`: upstream and downstream systems, shared identifiers, and event/API contracts in business terms.
   - `constraints-and-gaps.md`: hard limits, non-goals, rate/size caps, and known unsupported scenarios.
   - `changelog.md`: human-readable release notes for this version (use the `knowledge-diff` skill when updating an existing system).
5. **Capture UI screenshots (when the target system has a UI).** If `appUrl` is available or Playwright/browser tooling is configured, capture key screens at `1280x800` into `screenshots/<screen-slug>.png` (or `.webp`/`.svg` wireframe when running against fixtures). Mask or replace any real customer data, emails, tokens, or account numbers before saving. Register every captured file in `manifest.json` under `screenshots` with `id`, `file`, `title`, `caption`, and linked `capabilityIds`.
6. **Sanitize and validate.** Run the `knowledge-sanitize` skill, then call `validate_kit(localDir)` via `dojo-knowledge-publisher` MCP (or `node knowledge/mcp/kit-engine.mjs validate <dir>`) until zero errors remain.
7. **Emit `<systemId>-latest.json` pointer and publish.** When packaging for a distribution channel (GitHub Release, Confluence attachment, shared folder, or HTTP index), emit the companion `<systemId>-latest.json` pointer file (`schemaVersion`, `systemId`, `version`, `sha256`, `assetFile`, `generatedAt`, `summary`) alongside the ZIP archive so Dojo can detect updates without downloading the full ZIP. Submit drafts through `submit_kit_draft(systemId, localDir)` via `dojo-knowledge-publisher` MCP when publishing through Dojo's Gate.

## Hard rules

- Never copy raw source code files, stack traces, internal private IPs, secrets, connection strings, or customer PII into the output folder.
- Never invent capabilities that are not verified in the repository. If behavior is uncertain or behind an unshipped flag, mark it `partial`, `beta`, or add it to `knownGaps`.
- Keep each paragraph in Markdown on a single line (no hard wraps) and use Mermaid for diagrams.
