# Dojo host

The `.NET 10` BFF and gateway that serves the Angular shell, validates the deployment's brand and module bundle at start-up, handles Keycloak OpenID Connect sign-in, reverse-proxies external module APIs via YARP, relays server-side events to the shell's in-app event bus over Server-Sent Events, and exposes the MVP Gate and audit API.

## Running and testing

```bash
dotnet test Dojo.Host.slnx
dotnet run --project Dojo.Host
```

## Responsibilities

- **Startup brand validation (`Brand/BrandBundleValidator.cs`)**: validates `brand.json` and `modules.json` against the same schema, asset presence, cross-file module coverage, and WCAG AA contrast floors (4.5:1 text, 3.0:1 focus rings in both light and dark themes) as `shell/scripts/check-brand.test.ts`. Refuses to start on an invalid bundle rather than serving a half-branded console.
- **Dynamic module reverse proxy (`Proxy/ModuleProxyConfigProvider.cs`)**: routes `/api/modules/{moduleId}/*` to each backend declared under `Host:ModuleBackends`, strips untrusted client `X-Dojo-*` headers, and injects `X-Dojo-Correlation-Id`, `X-Dojo-Flavor`, `X-Dojo-Module-Id`, and verified user identity headers.
- **Auth BFF seam (`/api/auth/me`)**: configures Keycloak OIDC cookie authentication when `Host:Auth:Authority` and `Host:Auth:ClientId` are set, exposing read-only user identity and scopes to the shell's `DOJO_AUTH` port without exposing raw tokens to browser JavaScript.
- **Realtime event relay (`GET /api/events`)**: streams backend Gate and workflow events as SSE `data:` frames bridged into `DOJO_EVENT_BUS`.
- **Gate & audit API (`/api/gate/submissions`)**: accepts idempotent `DOJO_GATED_SAVE` proposals, records an immutable audit trail, refuses non-human or unauthenticated approvals (`403`), and dispatches HMAC-SHA256 signed `POST /internal/effects/execute` callbacks (`X-Dojo-Signature-256`) or in-process built-in module handlers after a named person approves.
- **Knowledge Base API (`/api/modules/knowledge/*`)**: multi-system context catalog, auto-synthesized cross-system landscape and shared concepts, UI screenshot serving, structured version diffs, cross-system search, per-user download freshness tracking, local `workspace-manifest.json` freshness checks, portable Claude-ready multi-system ZIP downloads (with `CLAUDE.md`, `.claude/skills/`, `screenshots/`, `cross-system/`, and offline `index.html`), and Gate-enforced draft publication with secret scanning.
