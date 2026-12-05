# Plan: harden the Gate

Status: proposed, revised 5 December 2026 after the workflow engine landed ([workflows.md](../workflows.md)). Nothing in this plan is built yet. It turns the Gate into one a team can rely on: only the people a policy names may decide, nothing reaches a gated resource except through the Gate, every proposal carries its evidence, and a decision can send work back, stop it, or reopen it. The Gate inbox in [gate.md](../gate.md) stays the one screen for all of it.

## What changed with the workflow engine

The embedded Shokunin engine settled the storage question and opened a better design. Each proposal is now a durable `dojo-gate-submission` statechart entity (`host/Dojo.Host/Shokunin/ShokuninGateStore.cs`) on Shokunin's FileSystem, PostgreSQL or MongoDB store. That changes the plan in four ways:

- **No separate database.** The earlier EF Core, PostgreSQL and SQLite pull requests are dropped. Desktop uses the FileSystem store and a shared host uses Shokunin's PostgreSQL provider, which matches where the org's platforms are heading.
- **The lifecycle is a statechart.** Decline, reject, reopen, withdraw and the effect's retries become states and transitions of version 2 of the platform statechart, instead of hand-written C#. Shokunin pins every entity to its definition version, so items submitted under version 1 finish under version 1.
- **No outbox of our own.** A Shokunin state can launch an activity workflow, and Shokunin bounds an activity's retries (`maxRetries` with a defined `onExhausted`). Delivering the approved effect becomes the activity of an `applying` state, and its completion or exhaustion drives the next transition.
- **The Gate becomes a child, so others share it without bridges.** Shokunin v0.4.1 has parent and child entities: a child's changes notify its parent, and a parent's guards can read `children.byType.<type>.byState.<state>`. Any statechart that needs a person's decision (a code change, a Catalog admission, a business workflow) opens a Gate item as its child and waits in a state whose guard reads that child. The inbox shows every one of them.

## Where the Gate stands now

| # | Gap | Where |
| --- | --- | --- |
| 1 | **The Gate can be bypassed through the engine's own API.** Every signed-in person, and every anonymous loopback caller when no identity provider is set, gets all six Shokunin scopes. So `POST /api/modules/workflows/v1/entities/gate-3/commands` with `gate.approve` approves an item without the Gate's person check, and its payload can rewrite the stored record and audit trail. `POST /v1/definitions` publishes a definition without going through the Gate, including a new version of `dojo-gate-submission` itself. | `DojoShokuninCurrentUser.cs`, `ShokuninHostSetup.cs` |
| 2 | Anyone signed in whose token simply lacks `actor_type=agent` counts as a person; the check fails open. | `Program.cs`, `DojoShokuninCurrentUser.cs` |
| 3 | The submitter may approve their own proposal. | `GateService.DecideAsync` |
| 4 | Submit accepts anonymous callers; list, get and `/api/events` need no sign-in. | `Program.cs` |
| 5 | The whole record, audit trail included, is sent as event data on every transition, so the audit is only as trustworthy as whoever can send an event (see gap 1), and it grows with every write. | `ShokuninGateStore` |
| 6 | Ids (`gate-<n>`) and the idempotency index live in process memory and are rebuilt at start-up, and every write takes a process-local lock, so only one host instance may serve a store. `List()` reads every Gate entity on every call. | `ShokuninGateStore` |
| 7 | In Remote engine mode the Gate falls back to memory and loses everything on restart. | `ShokuninHostSetup.AddDojoShokunin` |
| 8 | The effect runs once, outside the transition, with no retry, and its signature has no timestamp; an external module without a secret gets unsigned callbacks. Idempotency keys are global across callers. | `GateService` |
| 9 | Outcomes are approve or decline, and decline lands in the terminal `rejected` state. The decline reason is required only by the inbox form. | `dojo-gate-submission` v1 |
| 10 | No named approvers, no evidence, and a decision is not tied to the revision the person saw. | contract |
| 11 | The desktop sidecar forwards no sign-in, so desktop decisions are refused, while the same sidecar grants loopback callers every engine scope. | `desktop/`, loopback auth |

Gap 1 is the most urgent: until it is closed, every other check is advisory.

## What hardened means

- **One door.** The Gate's entity type and the platform definitions can be changed only by the host's own Gate code. Human sessions read the engine; they change it only through gated endpoints.
- **Named approvers, as data.** A Gate policy, loaded from the deployment's data and never from code, says who may decide what. It names identity-provider groups, not people.
- **Evidence.** A proposal says why it is safe to approve, and the policy can require kinds of evidence before approve is offered.
- **Four outcomes and a reopen,** lining up with Hoshin's human-only decisions.
- **Fail closed.** Only a positive signal makes a caller a person.

## The lifecycle: `dojo-gate-submission` version 2

```mermaid
stateDiagram-v2
    [*] --> awaiting_approval : submit (revision 1)
    awaiting_approval --> applying : gate.approve (quorum met)
    awaiting_approval --> declined : gate.decline with reason
    awaiting_approval --> rejected : gate.reject with reason
    awaiting_approval --> withdrawn : gate.withdraw by submitter
    declined --> awaiting_approval : gate.revise (revision n+1)
    declined --> awaiting_approval : gate.reopen with reason
    rejected --> awaiting_approval : gate.reopen with reason
    applying --> applied : effect activity succeeded
    applying --> effect_failed : retries used up
    effect_failed --> applying : gate.retry_effect
    applied --> awaiting_approval : gate.reopen, only if the module accepts it
    withdrawn --> [*]
    applied --> [*]
```

- **Decline** sends it back: the submitter answers with a new revision (new draft hash and evidence). This is Hoshin's `decline`.
- **Reject** stops it. This is Hoshin's `reject`.
- **Reopen** brings a decided item back with a reason. Reopening an applied item works only when the owning module accepts a `reopened` effect; otherwise undo is a new proposal. This is Hoshin's `reopen`.
- **Applying** runs the effect as the state's activity, signed and with bounded retries. A parent that waits on a Gate child waits for `applied`, not for the approval alone.
- Each event carries only what it adds (decision, reason, revision, actor), never the whole record. The audit trail is read from Shokunin's transition log (`GET /v1/entities/{id}/transitions`, append-only, with the actor on each transition) plus the effect results, instead of an array the events overwrite.
- A decision names the revision it was made on; a stale revision is refused with `409`.
- Ids become ULIDs and idempotency is checked against the store under the engine's per-entity lock, so several host instances can share a PostgreSQL store. The inbox lists through the engine's paged, state-filtered query.

## Gate policy (named approvers)

A deployment points the host at a policy file (`Host:Gate:PolicyPath`). The real file lives with the team that owns the deployment; this repository ships only the JSON schema and a clearly marked sample under `shell/deployments/support-example/`. The host validates it at start-up like the brand bundle.

A rule matches on module, resource type and action (most specific wins, with a required default) and sets `approvers` (identity-provider groups or roles; the claim name is configured), `minApprovals` (default 1), `allowSelfApproval` (default `false`), `requiredEvidence`, and `rejecters` and `reopeners` (default: the approvers). The host checks the rule before it sends any event, records the policy's content hash on the transition, and answers each item with the caller's `eligibility` so the inbox shows why someone may not decide. With `minApprovals` above 1, each approval is a transition that stays in `awaiting_approval` until a guard sees the quorum.

## Evidence on a proposal

A proposal and each revision carry `evidence`: a list of `{ kind, label, uri, hash, summary }`, with kinds as open slugs that the policy can require (for example `test-run`, `review`, `diff`, `run-transcript`, `document`, `pull-request`). The Gate stores references and hashes, not the artifacts.

## Who is a person, and the engine's scopes

- Human sessions get read scopes on the engine by default. Write scopes (`definitions:publish`, `entities:write`, `commands:submit`) go only to the host's own service identity and to callers a deployment explicitly grants them to. Studio's publishing already goes through `/api/workflows/drafts` and the Gate; entity commands from the inbox and Studio go through host endpoints that apply the Gate's checks.
- Gate and platform entity types are reserved: the host refuses any external create or command for them on the engine's route, whatever the caller's scopes. A small upstream Shokunin change (reserved entity types that only in-process callers may touch) would make this a property of the engine rather than of Dojo's middleware.
- A caller is a person only on a positive signal (an interactive cookie session, or a bearer token whose configured claim says so). A token without it is treated as an agent: agents may submit and read, never decide.
- Every Gate endpoint and `/api/events` requires a signed-in caller. Cookie-authenticated POSTs need an antiforgery header.
- Local loopback identity is accepted only with a per-launch secret that the desktop wrapper hands to its sidecar, so other local processes and web pages cannot borrow it. For development without an identity provider, an explicit `Host:Auth:DevIdentity` replaces the anonymous fallback and is refused outside `Development`.
- **Desktop.** Team mode signs in with OIDC (authorization code and PKCE through the system browser and a loopback redirect, tokens kept by the Rust side in the operating system's credential store) and talks to the team's host. Personal mode keeps the local FileSystem engine with the operating system user as the only person, allowed only when the policy says `localOperator: true`.

## Lining up with Hoshin and the Catalog

| Hoshin | Gate | Resource type (example) |
| --- | --- | --- |
| `accept` a document | approve | `hoshin-document` |
| approve a built change | approve | `hoshin-change` |
| `decline <reason>` | decline | `hoshin-change` |
| `reject` | reject | `hoshin-document`, `hoshin-change` |
| `reopen <document>` | reopen | `hoshin-document` |

Hoshin.Net PR #27 runs the light track as Shokunin statecharts in its own `Hoshin.Host`, where people's decisions arrive as events. With Gate children, a Hoshin state that waits on a person opens a Gate child and its guard reads the child's state, so no bridge code turns Gate outcomes into Hoshin events. That needs both charts in one engine; if Hoshin keeps its own host, a thin relay copies the Gate outcome across instead. Which way is an open question below.

Catalog admission follows the same shape: a `catalog-entry` statechart in the deployment's data, a draft staged and hashed the way `WorkflowDraftService` stages workflow definitions, and a Gate child per admission with a policy of two approvers. The Catalog stays a versioned data repository read by the host; only its admission flow runs on the engine.

## Pull requests, in order

| # | Branch | What it does | Depends on |
| --- | --- | --- | --- |
| 1 | `fix/gate-close-engine-bypass` | Read-only engine scopes for human sessions, write scopes only for the host's service identity; refuse external creates and commands on reserved Gate and platform entity types; per-launch secret for loopback identity. Tests that try each bypass. | none |
| 2 | `fix/gate-lock-down` | Sign-in on every Gate endpoint and `/api/events`; fail-closed person check; no self-approval; host-enforced decline reason; idempotency scoped to module and submitter; mandatory signing secret and signed timestamp for external effects; `DevIdentity`; antiforgery. | none |
| 3 | `feat/gate-statechart-v2` | Version 2 of `dojo-gate-submission` with the lifecycle above, the effect as the `applying` activity with bounded retries, minimal event payloads, audit from the transition log, ULIDs, store-checked idempotency, paged listing. Remote engine mode keeps the Gate on the remote engine through its HTTP client instead of memory. | 1 |
| 4 | `feat/gate-policy` | Policy schema and start-up validation, sample policy, rule matching, quorum guard, `requiredEvidence`, policy hash on the transition, per-caller `eligibility`, "waiting for me". | 2, 3 |
| 5 | `feat/gate-evidence-revisions` | `evidence` on proposals, revisions with their own draft hash, decisions bound to a revision. | 3 |
| 6 | `feat/gate-child-items` | Open a Gate item as the child of any entity, documented with a sample parent statechart that waits on it; Studio's publishing moves onto the same pattern. | 3 |
| 7 | `feat/gate-inbox-hardened` | The inbox for all of it: evidence, revisions, Approve, Decline, Reject and Reopen with reasons, eligibility reasons, effect status and retry, parent links. Fixture mode, screenshots and `docs/gate.md` updated. | 4, 5, 6 |
| 8 | `feat/desktop-sign-in` | Team mode with OIDC and PKCE and bearer forwarding from Rust; personal mode gated by `localOperator`. | 1, 2, 4 |
| 9 | later | Catalog admission on Gate children, then Hoshin's waits on Gate children. | 6, Hoshin.Net PR #27 |

PRs 1 and 2 are independent and small, and should go first. An optional upstream Shokunin PR for reserved entity types can follow PR 1 and replace its middleware.

## Open questions

1. **One engine for Hoshin and Dojo?** Gate children work without glue only when Hoshin's charts run in the same engine as Dojo's Gate. Should Hoshin's charts run in Dojo's engine (or a shared remote one), or keep `Hoshin.Host` and relay outcomes?
2. **Which identity-provider claim says "person"?** One configured claim, or the interactive client id, that only interactive sign-ins carry.
3. **Reopening an applied item:** only when the module accepts a `reopened` effect, as proposed, or never?
4. **Quorum shape for the Catalog:** two distinct approvers, or two different groups such as an owner and a steward?
5. **Personal mode at all,** or team mode for anything gated?
6. **Retention and export** of decided items and their transition logs, given that audit records belong to the owning teams.
7. **Visibility:** everyone signed in sees every item, or only items their groups may decide or submitted?
8. **Existing version 1 items:** let them finish on version 1 as Shokunin's pinning does by default, or migrate waiting ones?
