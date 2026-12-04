# Dojo

Dojo is a gated agent network: AI agents do the work, and named people make the decisions. An agent is a packaged set of skills and tools for one role; the domain knowledge it works with is handed to it as context when it runs; and every workflow passes through gates where automatic evidence checks run and a named person decides before anything leaves the network.

This repository is where the Dojo **system** is built: the shell, the host, the catalog, the gate and the pieces that run agents.

## What does not live here

Domain data stays out of this repository. Context and domain knowledge (standards, policies, rules, templates), the catalog's entries, workflow definitions for a business, audit records and the code of systems Dojo builds all live in their own repositories and stores, owned by the teams they belong to. This repository may hold samples and test fixtures, clearly marked, never a team's real data.

## Read first

- [docs/concept.md](docs/concept.md): the concept. Role, context and gate; cookie cutter agents; gated workflows; the catalog; the runner; who owns what; roadmap.
- [docs/at-a-glance.md](docs/at-a-glance.md): the one-page picture ([PDF](docs/assets/dojo-at-a-glance.pdf)).
- [docs/ui-shell.md](docs/ui-shell.md): the recommended UI shell and module layout.
- [docs/white-labelling.md](docs/white-labelling.md): the white-labelling requirement in full.
- [docs/external-modules.md](docs/external-modules.md): how an external federated module plugs into the shell and what platform pieces are required.
- [shell/README.md](shell/README.md): the Angular shell, how a deployment is branded, and how it reaches its backends.
- [CONTRIBUTING.md](CONTRIBUTING.md): branch naming, Conventional Commits, local checks, and pull request rules.

## White-labelling is a first-class requirement

Dojo must deploy under a different name, colors, branding, logo and icons through configuration, not code changes. Every brand-specific value is a brand or theme token supplied to a deployment at start-up; the same build serves every brand. "Dojo" and its default look (dark sumi-ink palette, IBM Plex type, a single azure accent, kanji seals per module) are simply the default brand bundle.

Dojo comes in two flavors that are the same system: an **engineering Dojo** that builds systems, and **domain Dojos** that hold one business team's agents and workflows (for example, a customer support Dojo). A flavor differs only by data (modules switched on, catalog, domain knowledge) and by brand. There is no flavor-specific code. See [docs/white-labelling.md](docs/white-labelling.md) for the rules, the shape of a brand bundle and the acceptance test.

## Stack

- **Backend:** .NET (the Dojo host, catalog, gate and audit APIs), with sign-in through Keycloak.
- **Frontend:** Angular, a web-first shell using Native Federation, with SpartanNG primitives and signals.
- **Runner:** a headless service that starts a fresh, isolated agent session per unit of work.

## Status

The Angular shell is in `shell/`: the console frame, white-labelling from a brand bundle, and jig's contract layer for HTTP and IPC. The modules, the .NET host and the runner are not built yet. Decisions and open questions are in the documents above.

## Conventions

- Markdown has no hard wraps: each paragraph is one line.
- Diagrams are Mermaid.
- Every change goes on a `<type>/<kebab-case>` branch and through a pull request with Conventional Commits (`CONTRIBUTING.md`), enforced in CI.
