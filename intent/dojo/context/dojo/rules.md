# Rules: dojo

## Rules the system enforces

| # | Rule | Provenance | Note |
|---|---|---|---|
| C1 | No product names, colors, logos, or flavor branches exist in compiled code. | seen in code | Carried over from the 1.0.0 knowledge kit (white-label-shell); refresh with the hoshin context skill to re-read it against the code. |
| C2 | Every enabled module in modules.json must have matching brand metadata in brand.json. | seen in code | Carried over from the 1.0.0 knowledge kit (white-label-shell); refresh with the hoshin context skill to re-read it against the code. |
| C3 | Text pairs must meet 4.5:1 WCAG AA contrast and focus rings 3.0:1 in both light and dark themes. | seen in code | Carried over from the 1.0.0 knowledge kit (white-label-shell); refresh with the hoshin context skill to re-read it against the code. |
| C4 | AI agents can submit drafts to the Gate but cannot approve or reject them. | seen in code | Carried over from the 1.0.0 knowledge kit (host-gate-bff); refresh with the hoshin context skill to re-read it against the code. |
| C5 | Startup refuses to boot if the configured brand bundle fails schema or WCAG AA contrast checks. | seen in code | Carried over from the 1.0.0 knowledge kit (host-gate-bff); refresh with the hoshin context skill to re-read it against the code. |
| C6 | Approved effects invoke module callbacks signed with X-Dojo-Signature-256. | seen in code | Carried over from the 1.0.0 knowledge kit (host-gate-bff); refresh with the hoshin context skill to re-read it against the code. |
| C7 | Published system kits and intents pass secret scanning and human Gate approval before going live. | seen in code | Carried over from the 1.0.0 knowledge kit (knowledge-base); refresh with the hoshin context skill to re-read it against the code. |
| C8 | Cross-system landscapes and shared concepts are auto-synthesized deterministically from declared integrations. | seen in code | Carried over from the 1.0.0 knowledge kit (knowledge-base); refresh with the hoshin context skill to re-read it against the code. |
| C9 | Every downloaded workspace includes CLAUDE.md, consumer skills, workspace-manifest.json, screenshots, and an offline index.html viewer. | seen in code | Carried over from the 1.0.0 knowledge kit (knowledge-base); refresh with the hoshin context skill to re-read it against the code. |
| C10 | Angular static assets are embedded inside the Tauri binary and never fetched from the web. | seen in code | Carried over from the 1.0.0 knowledge kit (desktop-portable); refresh with the hoshin context skill to re-read it against the code. |
| C11 | Presence of portable.marker switches settings and default workspaces to ./data/ beside the executable. | seen in code | Carried over from the 1.0.0 knowledge kit (desktop-portable); refresh with the hoshin context skill to re-read it against the code. |
| C12 | ZIP extraction enforces zip-slip path traversal protection. | seen in code | Carried over from the 1.0.0 knowledge kit (desktop-portable); refresh with the hoshin context skill to re-read it against the code. |
| C13 | Saving in desktop mode persists desktop-settings.json and reconfigures or restarts the sidecar live. | seen in code | Carried over from the 1.0.0 knowledge kit (runtime-settings); refresh with the hoshin context skill to re-read it against the code. |
| C14 | Browser mode persists preferences locally without throwing network errors. | seen in code | Carried over from the 1.0.0 knowledge kit (runtime-settings); refresh with the hoshin context skill to re-read it against the code. |
| C15 | Unknown or empty message categories fall back cleanly to the built-in waiting category. | seen in code | Carried over from the 1.0.0 knowledge kit (shared-status-messages); refresh with the hoshin context skill to re-read it against the code. |
| C16 | Auto-rotation respects prefers-reduced-motion accessibility settings. | seen in code | Carried over from the 1.0.0 knowledge kit (shared-status-messages); refresh with the hoshin context skill to re-read it against the code. |
| C17 | OpenTelemetry runtime loads lazily so initial shell bundle size stays within budget. | seen in code | Carried over from the 1.0.0 knowledge kit (user-activity-otel); refresh with the hoshin context skill to re-read it against the code. |
