# Plan: harden the Gate

Status: proposed, revised 5 December 2026 for the workflow engine ([workflows.md](../workflows.md)) and for the single-user desktop. Nothing in this plan is built yet.

Dojo today is a desktop app for one person: agents do the work and the person approves. The Gate is where that line is drawn, so hardening it means one thing first: **an agent can propose, but only the person at the desktop can decide**, and there is no way around the Gate to the things it guards. Named approvers, quorums and team sign-in matter only once Dojo serves several people; they are kept as a later phase at the end, and the formats below leave room for them. Hoshin and the Catalog use the same Gate and the same rule, and rely on Dojo for who may decide.

## What changed with the workflow engine

The embedded Shokunin engine settled storage and opened a better design. Each proposal is a durable `dojo-gate-submission` statechart entity (`host/Dojo.Host/Shokunin/ShokuninGateStore.cs`) on the FileSystem store on the desktop, or Shokunin's PostgreSQL store on a server later.

- **No separate database or outbox.** A Shokunin state can launch an activity workflow with bounded retries (`maxRetries` with a defined `onExhausted`), so delivering an approved change becomes the activity of an `applying` state.
- **The lifecycle is a statechart.** Decline, reject, reopen, withdraw and the effect's retries become version 2 of the platform statechart. Shokunin pins every entity to its definition version, so items submitted under version 1 finish under version 1.
- **The Gate becomes a child, so others share it without bridges.** Shokunin v0.4.1 has parent and child entities: a child's changes notify its parent, and a parent's guards can read `children.byType.<type>.byState.<state>`. Any statechart that needs the person (a Hoshin change, a Catalog admission, a business workflow) opens a Gate item as its child and waits in a state whose guard reads it. The inbox shows all of them.

## The threat on a single-user desktop

The person and the agents run on the same machine as the same operating-system user. Agents run headless and can make HTTP calls, so they can reach the sidecar on its loopback port (an ephemeral port is easy to find). The question for every request is therefore not "who is signed in" but **"is this the person's desktop window, or something else on this machine?"**

| # | Gap | Where |
| --- | --- | --- |
| 1 | **An agent can approve through the engine's own API.** With no identity provider, every loopback caller becomes `user:local` with all six Shokunin scopes. So `POST /api/modules/workflows/v1/entities/gate-3/commands` with `gate.approve` approves an item and can rewrite its stored record and audit trail; `POST /v1/definitions` publishes a definition, including a new `dojo-gate-submission`, without the Gate. | `DojoShokuninCurrentUser.cs`, `ShokuninHostSetup.cs` |
| 2 | **The person cannot approve on the desktop.** The decide endpoint wants an authenticated person, and the sidecar has no way to say the request came from the desktop window, so every desktop decision is refused. | `Program.cs`, `desktop/src-tauri/src/lib.rs` |
| 3 | The person check fails open where sign-in exists: a token that simply lacks `actor_type=agent` counts as a person. | `Program.cs` |
| 4 | Each event carries the whole record, audit trail included, so the audit is only as trustworthy as whoever can send an event (gap 1). | `ShokuninGateStore` |
| 5 | The effect runs once, outside the transition, with no retry. | `GateService` |
| 6 | Outcomes are approve or decline, and decline lands in the terminal `rejected` state. The decline reason is required only by the inbox form. | `dojo-gate-submission` v1 |
| 7 | No evidence, and a decision is not tied to the revision the person saw. | contract |
| 8 | In Remote engine mode the Gate falls back to memory. | `ShokuninHostSetup.AddDojoShokunin` |

## Who is the person

- **The desktop window is the person.** The desktop wrapper generates a secret at each launch, passes it to the sidecar it starts, and attaches it to every request it forwards from the window (and to any direct window-to-sidecar call, such as the Studio modules'). A request with the secret is the person, `user:local`. The secret never reaches the window's JavaScript or the disk.
- **Everything else is an agent.** A loopback request without the secret is `agent:local`: it may read the engine and the Gate and submit proposals, and nothing more. Agents launched by Dojo's runner can carry their own run identity in a header so the audit names the run, but that never makes them the person.
- **Fail closed.** No secret and no positive person signal means agent. Where sign-in exists (a server, later), the same rule holds: only a configured positive claim makes a caller a person.
- **One door to what the Gate guards.** The Gate's entity types are reserved: the host refuses any external create or command for them on the engine's route, whoever sends it. Engine writes that the Gate guards (definition publishing and deprecation) go only through the gated draft endpoints; the raw engine write endpoints take writes only from the person, never from agents. A small upstream Shokunin change (reserved entity types only in-process callers may touch) would make the first rule the engine's own.
- **Browser development.** Running the shell in a browser against a development host uses an explicit `Host:Auth:DevIdentity`, which the host refuses outside the `Development` environment.

## The lifecycle: `dojo-gate-submission` version 2

```mermaid
stateDiagram-v2
    [*] --> awaiting_approval : submit (revision 1)
    awaiting_approval --> applying : gate.approve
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

- **Decline** sends it back for a new revision. **Reject** stops it. **Reopen** brings a decided item back with a reason; reopening an applied item works only when the owning module accepts a `reopened` effect, otherwise undo is a new proposal. These are Hoshin's `decline`, `reject` and `reopen`.
- **Applying** runs the effect as the state's activity with bounded retries. A parent waiting on a Gate child waits for `applied`, not for the approval alone.
- Only the person may send approve, decline, reject, reopen and retry; the submitter (usually an agent) may revise and withdraw. The host checks this before it sends any event.
- Each event carries only what it adds (decision, reason, revision, actor), never the whole record. The audit trail is read from Shokunin's transition log (`GET /v1/entities/{id}/transitions`, append-only, actor on each transition) plus the effect results.
- A decision names the revision it was made on; a stale revision is refused with `409`, so the person never approves something they did not see.

## Evidence and the Gate policy

A proposal and each revision carry `evidence`: a list of `{ kind, label, uri, hash, summary }`, with kinds as open slugs (for example `test-run`, `review`, `diff`, `run-transcript`, `document`, `pull-request`). The Gate stores references and hashes, not the artifacts.

A small policy file, from the deployment's data (`Host:Gate:PolicyPath`, with a schema and a marked sample in this repository), says per module, resource type and action which evidence kinds must be present before approve is offered. It is shaped so the multi-user phase can add approver groups and quorums to the same rules without a new format.

## Hoshin and the Catalog on the same Gate

Hoshin uses Dojo's Gate and relies on Dojo's permissions: inside Dojo, Hoshin's statecharts run in Dojo's engine, and each state that waits on a person opens a Gate child and waits on it.

| Hoshin | Gate | Resource type (example) |
| --- | --- | --- |
| `accept` a document | approve | `hoshin-document` |
| approve a built change | approve | `hoshin-change` |
| `decline <reason>` | decline | `hoshin-change` |
| `reject` | reject | `hoshin-document`, `hoshin-change` |
| `reopen <document>` | reopen | `hoshin-document` |

This asks one thing of Hoshin.Net: today PR #27 runs the light track in its own `Hoshin.Host` sidecar, which takes people's decisions as events from the Workbench and has its own token. Inside Dojo, Hoshin's definitions and activity steps need to register into a host's engine instead, and its human-decision states need to wait on a Gate child rather than on a direct event. `Hoshin.Host` can stay for running Hoshin outside Dojo. That change belongs in Hoshin.Net, after PR #27.

Catalog admission follows the same shape: a `catalog-entry` statechart in the deployment's data, a draft staged and hashed the way `WorkflowDraftService` stages workflow definitions, and a Gate child per admission decided by the person.

## Pull requests, in order

| # | Branch | What it does | Depends on |
| --- | --- | --- | --- |
| 1 | `fix/gate-desktop-person` | The per-launch secret from the desktop wrapper; the person versus agents on loopback; agents read and submit only; reserved Gate entity types; engine writes from the person only; fail-closed person check; host-enforced decline reason; `DevIdentity`. Desktop decisions start working. Tests that try each bypass as an agent. | none |
| 2 | `feat/gate-statechart-v2` | Version 2 of `dojo-gate-submission` with the lifecycle above, the effect as the `applying` activity with bounded retries, minimal event payloads, audit from the transition log, idempotency checked against the store. Remote engine mode keeps the Gate on the remote engine instead of memory. | 1 |
| 3 | `feat/gate-evidence-revisions` | `evidence` on proposals, revisions with their own draft hash, decisions bound to a revision, and the evidence policy file. | 2 |
| 4 | `feat/gate-child-items` | Open a Gate item as the child of any entity, with a sample parent statechart that waits on it; Studio's publishing moves onto the same pattern. | 2 |
| 5 | `feat/gate-inbox-hardened` | The inbox for all of it: evidence, revisions, Approve, Decline, Reject and Reopen with reasons, effect status and retry, links to the parent item. Fixture mode, screenshots and `docs/gate.md` updated. | 3, 4 |
| 6 | later | Catalog admission on Gate children in this repository, and Hoshin's charts in Dojo's engine (a Hoshin.Net change after its PR #27). | 4 |

PR 1 is small, closes the bypass and makes the desktop usable for approvals, so it goes first. The earlier plan's separate sign-in, approver-policy and desktop sign-in pull requests move to the later phase below.

## Later: when Dojo serves several people

Dojo takes over permissions and isolation for everyone who uses its Gate, Hoshin included:

- Sign-in with the organization's identity provider, on the server and from the desktop (authorization code with PKCE through the system browser), with human sessions holding read scopes on the engine and writes going through gated endpoints.
- Named approvers as policy data, by identity-provider group, on the same policy rules: `approvers`, `minApprovals`, no self-approval, `rejecters` and `reopeners`, the policy hash recorded on each decision, and per-caller eligibility in the inbox.
- Sign-in required on every Gate endpoint and on `/api/events`, antiforgery on cookie-authenticated writes, idempotency scoped to the submitter, and signed timestamps on effects sent to external modules.
- Visibility, retention and export of decided items, and several host instances sharing one PostgreSQL store.

## Open questions

1. **Reopening an applied item:** only when the module accepts a `reopened` effect, as proposed, or never?
2. **Run identity:** should an agent's proposals name the run that made them (from the runner), so the person sees which run is asking?
3. **Existing version 1 items:** let them finish on version 1, as Shokunin's pinning does by default, or migrate waiting ones?
