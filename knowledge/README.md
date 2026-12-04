# Knowledge Base Kit Tooling

This directory holds the portable **Knowledge Base** package standard, JSON schemas, engineer-side extraction skills, consumer-side Claude skills, zero-dependency MCP servers, and clearly marked fictional sample fixtures.

No real organization, product, or domain data lives here. Real system contexts and KB articles live in runtime storage owned by each team and enter the Knowledge Base through Dojo's Gate.

## Layout

- `schemas/`: JSON schemas for `manifest.json`, `capabilities.json`, `workspace-manifest.json`, and `kb-article.json`.
- `skills/producer/`: Agent skills (`knowledge-extract`, `knowledge-diff`, `knowledge-sanitize`) that engineers run against any application repository to produce sanitized context and UI screenshots.
- `skills/consumer/`: Agent skills (`system-enquiry`, `gap-analysis`, `draft-intent`) automatically bundled into `.claude/skills/` inside every downloaded workspace folder.
- `templates/CLAUDE.md`: Grounding instructions bundled at the root of every downloaded workspace folder.
- `mcp/kit-engine.mjs`: Zero-dependency CLI and library for validating kits (schema, secret/PII scan, screenshot existence, token budget), computing diffs, auto-synthesizing cross-system Mermaid landscapes and shared concepts, and building portable Claude folders with an offline `index.html` viewer.
- `mcp/knowledge-publisher-mcp.mjs`: Engineer-side stdio MCP server (`list_systems`, `get_published_kit`, `validate_kit`, `diff_kits`, `build_workspace`, `submit_kit_draft`).
- `mcp/knowledge-reader-mcp.mjs`: Optional consumer-side stdio MCP server for Claude Desktop and Claude Code (`check_workspace_freshness`, `search_capabilities`, `get_system_section`, `list_screenshots`, `submit_intent_draft`).
- `catalog/`: Bundled self-knowledge catalog for the **Dojo Platform** itself (`systems/dojo/1.0.0/` with real UI screenshots and `articles/dojo-release-and-packaging-guide.json`), staged into desktop/portable builds as the first Knowledge Base entry and published to GitHub Releases.
- `scripts/build-dojo-kit.mjs`: Validates `catalog/systems/dojo/1.0.0/` and builds the portable `dojo-knowledge-workspace.zip` + `.sha256` release asset.
- `scripts/build-producer-plugin.mjs`: Bundles the installable engineer-side **Knowledge Base Producer Plugin** (`dojo-knowledge-producer-plugin.zip` + `.sha256`) containing `.claude-plugin/plugin.json`, `.mcp.json`, producer skills, schemas, templates, `scripts/package-kit.mjs`, and `install.mjs`.
- `samples/`: Fictional fixtures (`acme-billing` v1.0.0 and v1.1.0, `acme-claims` v1.0.0, synthetic SVG screenshots, and a sample KB article) used for automated tests and dual-brand demos.

## Bundled Dojo Knowledge Base, Engineer Producer Plugin & GitHub Releases

`.github/workflows/knowledge-release.yml` validates `knowledge/catalog/systems/dojo/1.0.0/`, runs `node knowledge/scripts/build-dojo-kit.mjs` and `node knowledge/scripts/build-producer-plugin.mjs`, and attaches both `dojo-knowledge-workspace.zip` (plus `dojo-latest.json` and `.sha256`) and `dojo-knowledge-producer-plugin.zip` (plus `.sha256`) to every `v*` GitHub Release. Engineers can load the extracted plugin directly with `claude --plugin-dir ./dojo-knowledge-producer-plugin`, or install it into any application repository via `node install.mjs --target /path/to/repo`.

## Quick CLI usage

```bash
# Bundle the installable Knowledge Base Producer Plugin (.zip + .sha256) from repo root
npm run build:kb-plugin

# Validate a system context folder (schema, secret scan, screenshot files, SHA-256)
node knowledge/mcp/kit-engine.mjs validate knowledge/catalog/systems/dojo/1.0.0

# Build the portable Dojo Platform Knowledge Base ZIP + SHA-256 checksum
node knowledge/scripts/build-dojo-kit.mjs

# Diff two versions of a system
node knowledge/mcp/kit-engine.mjs diff \
  knowledge/samples/systems/acme-billing/1.0.0 \
  knowledge/samples/systems/acme-billing/1.1.0

# Build a multi-system Claude workspace folder (with auto-synthesized landscape & offline viewer)
node knowledge/mcp/kit-engine.mjs build-workspace \
  "Sample Multi-System Workspace" \
  /tmp/kb-workspace \
  knowledge/samples/systems/acme-billing/1.1.0 \
  knowledge/samples/systems/acme-claims/1.0.0

# Run unit tests
node --test knowledge/mcp/kit-engine.test.mjs knowledge/scripts/build-producer-plugin.test.mjs
```

## Optional Claude Desktop / Claude Code MCP config

```json
{
  "mcpServers": {
    "dojo-knowledge-publisher": {
      "command": "node",
      "args": ["/path/to/dojo/knowledge/mcp/knowledge-publisher-mcp.mjs"],
      "env": { "DOJO_BASE_URL": "http://localhost:5000" }
    },
    "dojo-knowledge-reader": {
      "command": "node",
      "args": ["/path/to/dojo/knowledge/mcp/knowledge-reader-mcp.mjs"],
      "env": { "DOJO_BASE_URL": "http://localhost:5000" }
    }
  }
}
```
