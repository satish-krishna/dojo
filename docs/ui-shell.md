# UI shell

Status: the shell (`shell/`) and `.NET 10` host (`host/`) foundations are built: console layout, white-labelling from a brand bundle with open module IDs and `schemaVersion: 2` remote descriptors, `@satish-krishna/dojo-shell-contract` (the five shell primitives), the in-app event bus and notifications flyout, `@satish-krishna/dojo-module-harness`, `jig`'s HTTP/IPC transport layer, startup brand/WCAG validation, Keycloak OIDC BFF `/api/auth/me`, YARP module proxy, SSE event relay, and the durable Gate and audit API. Built-in modules on top of it: the Gate inbox, the agent catalog, agent runs (Kata's run screen), the Knowledge Base, and the Shokunin Studio modules (Workflows, Statecharts, Entities, Runs). Wiring `@angular-architects/native-federation` remote builds and the Code module remain next. See [external-modules.md](external-modules.md), [../shell/README.md](../shell/README.md), and [../host/README.md](../host/README.md).

## Recommendation

- **Web first, no Electron.** The shell is an Angular application using Native Federation, so each tool's screens load as a remote module. No tool needs Node in a desktop main process, the existing desktop tools are already Tauri, and the .NET backends would be sidecars anyway.
- **A .NET Dojo host** serves the shell, handles sign-in (Keycloak, OpenID Connect) and reverse-proxies each module's API.
- **Kata stays its own desktop app** for local runs. Inside Dojo, the agent runs module hosts Kata's run screen (the `@satish-krishna/kata-runner` package) as a built-in module, and the .NET host drives the `kata` binary through `Kata.Workflows`' streaming runner. There is no separate runner service. See [agent-runs.md](agent-runs.md).
- **The jig contract lives inside each module, not in the shell.** jig's operation registry and transport port (one frontend, two wires: HTTP and IPC; compile-time parity between routes and commands; a normalizing transport that maps failures to one error type) is how a module talks to its own backend. Known gaps to close before a module adopts it: no streaming or event operation kind (the runner streams events, and the code view has an events service), and the thick wire mirrors .NET use-cases in a Rust store, which is two implementations of one behavior.
- **The shell contract stays small.** A module gets five things from the shell and nothing else: the auth token, navigation registration, the theme and brand tokens (see [white-labelling.md](white-labelling.md)), an event bus, and a gated-save helper that routes every save through a gate.

```mermaid
flowchart LR
    subgraph browser[Browser]
        SHELL[Angular shell<br/>Native Federation host]
        M1[Catalog and domain knowledge]
        M2[Workflows]
        M3[Runs]
        M4[Code]
        M5[Gate]
        SHELL --> M1 & M2 & M3 & M4 & M5
    end
    HOST[.NET Dojo host<br/>sign-in, reverse proxy, brand config]
    SHELL --> HOST
    HOST --> A1[Catalog API]
    HOST --> A2[Workflow service]
    HOST --> A3[Runner service]
    HOST --> A4[Code explorer]
    HOST --> A5[Gate and audit API]
```

## Layout

An Azure-portal-style console: a top bar with the flavor switch, a collapsible side menu, breadcrumbs, a command bar per page, tables with a detail pane, and a notifications flyout that is the visible face of the event bus. Every save lands in the Gate, and the shell can outline the module seams for reviewers.

Modules in the engineering flavor: Home, Gate, Entities, Runs, Agent runs, Code, Workflows, Statecharts, Agent catalog, Domain knowledge.

Modules in a domain flavor, using a customer support Dojo as the example: the same shell and the same Home, Gate, Entities, Runs, Agent runs, Workflows, Statecharts, Agent catalog and Domain knowledge, with "Code" switched off and a domain module switched on in its place (for example a Requests module where a support agent drafts replies for a person to approve). Which modules a flavor shows is data, not code.

## Look

The concept prototype uses a dark "sumi-ink" default with a light "washi" theme, IBM Plex type, a single Hanada-azure accent, andon-style status chips (a dot and a label; pulsing amber means waiting on a person) and a kanji seal per module. All of that is the **default brand**, not a fixed design: every color, font, name, seal and icon comes from brand tokens so a deployment can replace them. See [white-labelling.md](white-labelling.md).
