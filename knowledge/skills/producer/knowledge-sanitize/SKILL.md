---
name: knowledge-sanitize
description: Audit a draft Knowledge Base context package for secrets, PII, raw source code, internal infrastructure details, and jargon before Gate submission.
---

# Knowledge Sanitize

Run this skill before calling `submit_kit_draft` so every Knowledge Base package is safe to download, share in SharePoint/Teams, and read in Claude Desktop or Claude Code.

## Checklist

1. **Zero secrets or credentials:** Confirm there are no API keys, bearer tokens, private keys, connection strings, passwords, or webhook secrets anywhere in JSON or Markdown files.
2. **Zero customer PII:** Replace any real names, email addresses, account numbers, or invoice IDs with clearly fictional placeholders.
3. **Zero raw source code or internal topology:** Ensure no raw source files, internal RFC1918 IPs, Kubernetes namespaces, or database hostnames leaked into the kit.
4. **Screenshot redaction:** Visually verify every file in `screenshots/` contains synthetic or redacted data only and matches an entry in `manifest.json`.
5. **Plain business language:** Replace implementation jargon (class names, table names, controller names) with business concepts defined in `data-and-concepts.md`.
6. **Run automated validator:** Execute `validate_kit(localDir)` via `dojo-knowledge-publisher` MCP (or `node knowledge/mcp/kit-engine.mjs validate <dir>`) and confirm zero validation or secret-scan issues.
