# Plan: harden the Gate

Status: proposed, 5 December 2026. Nothing in this plan is built yet. It turns the MVP Gate in `host/Dojo.Host/Gate/GateService.cs` into one that a team can rely on: decisions survive a restart, only the people a policy names may decide, every proposal carries its evidence, and a decision can send work back, stop it, or reopen it. The Gate inbox in [gate.md](../gate.md) stays the one screen for all of it.

## Where the Gate stands

The Gate today takes a proposal through `DOJO_GATED_SAVE`, keeps it in memory, lets a person approve or decline it, writes an audit trail, sends a signed effect to the owning module on approval, and publishes `gate.*` events over SSE. Reading the code turned up these gaps, in order of risk:

| # | Gap | Where |
| --- | --- | --- |
| 1 | Anyone who is signed in and has no `actor_type=agent` claim may decide. The human check fails open: a token that simply lacks the claim counts as a person. | `Program.cs`, decide endpoint |
| 2 | The person who submitted a proposal may approve it. | `GateService.DecideAsync` |
| 3 | Submit accepts anonymous callers (recorded as `anonymous`), and list, get and `/api/events` need no sign-in at all, so proposal titles and previews are readable by anyone who can reach the host. | `Program.cs` |
| 4 | Everything is in memory. A restart loses every waiting proposal and the audit trail, and ids restart at `gate-1`. | `GateService` |
| 5 | The effect runs once, after the decision is stored, with no retry. A crash or a failed callback leaves an approved item whose effect never ran. The signature has no timestamp, so a captured callback can be replayed, and an external module without a secret gets unsigned callbacks. | `DecideAsync`, `DispatchSignedEffectAsync` |
| 6 | Idempotency keys are global, so a second caller who reuses a key gets someone else's item back. | `Submit` |
| 7 | Outcomes are approve or decline only, and decline is stored as `rejected`, which mixes up two different things (send it back, and stop it). A decline comment is required by the inbox form but not by the host. | `DecideAsync` |
| 8 | A decision is not tied to what the person saw. The draft hash travels with the effect but nothing stops a decision on a stale view. | decide request |
| 9 | There are no named approvers and no evidence on a proposal. | contract |
| 10 | The desktop sidecar forwards no sign-in, so the host refuses every desktop decision. | `desktop/src-tauri/src/lib.rs` |

## What hardened means

- **Durable.** A proposal, its revisions, its decisions and its audit trail survive a restart, and an approved effect is delivered at least once.
- **Named approvers, as data.** A Gate policy, loaded from the deployment's data and never from code, says who may decide what. It names groups from the identity provider, not people, so no name lives in this repository.
- **Evidence.** A proposal says why it is safe to approve: links and hashes for test runs, reviews, diffs, run transcripts and the documents it relies on. The policy can require kinds of evidence before a decision is allowed.
- **Four outcomes and a reopen.** Approve, decline (send it back with a reason), reject (stop it), and reopen (bring a decided item back), with the submitter able to withdraw. These line up one to one with Hoshin's human-only decisions, so code changes can later share the inbox.
- **Fail closed.** Only a positive signal makes a caller a person; anything unknown is refused.

## The lifecycle

```mermaid
stateDiagram-v2
    [*] --> Waiting : submit (revision 1)
    Waiting --> Approved : approve
    Waiting --> Declined : decline with a reason
    Waiting --> Rejected : reject with a reason
    Waiting --> Withdrawn : submitter withdraws
    Declined --> Waiting : submitter sends revision n+1
    Approved --> EffectDone : effect delivered
    Approved --> EffectFailed : retries used up
    EffectFailed --> Approved : retry effect
    Rejected --> Waiting : reopen with a reason
    Declined --> Waiting : reopen with a reason
    EffectDone --> Waiting : reopen, only if the module accepts it
    Withdrawn --> [*]
    EffectDone --> [*]
```

- **Decline** means "not this, try again". The item stays open; the submitter answers with a new revision (new draft hash, new evidence) and it waits again. This is Hoshin's `decline`.
- **Reject** means "stop". No more revisions. This is Hoshin's `reject`.
- **Reopen** brings a decided item back to waiting, with a reason, by someone the policy allows. Reopening an approved item whose effect already ran is only possible when the owning module accepts a `reopened` effect (Hoshin reopens an accepted document this way); otherwise the host refuses and the person makes a new proposal to undo it. This is Hoshin's `reopen`.
- A decision names the revision it was made on. A decision on an older revision is refused with `409`, so nobody approves something they did not see.

The host owns this state machine as a small, pure C# type with no IO, tested on its own. Its state and event names are chosen so it could later run as a Shokunin statechart without changing the API (see the open questions).

## Gate policy (named approvers)

A deployment points the host at a policy file (`Host:Gate:PolicyPath`). The real file lives with the team that owns the deployment, like the Knowledge catalog; this repository ships only the JSON schema and a clearly marked sample under `shell/deployments/support-example/`. The host validates it at start-up the way it validates the brand bundle, and refuses to start on an invalid policy.

A rule matches on module, resource type and action (most specific wins, with a required default rule) and says:

- `approvers`: identity-provider groups or roles whose members may decide (the claim name is configurable, for example `groups` or `roles`);
- `minApprovals`: how many distinct approvers must approve (default 1; Catalog admission will want 2);
- `allowSelfApproval`: default `false`;
- `requiredEvidence`: evidence kinds that must be present before approve is offered;
- `reopeners` and `rejecters`: who may reopen and reject, defaulting to the approvers.

Every decision records the policy's content hash in the audit entry, so an audit can show which rules applied. Changing the policy file is itself expected to go through the Gate in the owning team's repository; the host only reads it. The host answers each item with the caller's `eligibility` (may decide, and if not, why), so the inbox shows the reason and never repeats the rules.

## Evidence on a proposal

A proposal and each later revision carry `evidence`: a list of `{ kind, label, uri, hash, summary }`. Kinds are open slugs validated against the policy (for example `test-run`, `review`, `diff`, `run-transcript`, `document`, `pull-request`). Evidence is immutable once submitted; a new revision brings new evidence. The host stores references and hashes, not the artifacts themselves, so no domain data lands in the Gate's store beyond what the submitting module chose to show.

## Storage

The Gate gets a domain-shaped port, `IGateStore` (submit, get, list with filters and paging, append a decision with an expected version, read and complete outbox entries), and the provider is chosen from configuration at start-up.

| Option | Fits | Against |
| --- | --- | --- |
| **PostgreSQL through EF Core (Npgsql)** | The team host. Where the org's platforms are heading; real transactions for decision plus outbox; row-level append-only audit enforced in the database. | Needs a server; the desktop cannot assume one. |
| **SQLite through the same EF Core model** | The desktop sidecar and local development. One model, one set of tests, a file next to the settings. | Single writer; not for a shared team host. |
| In-memory | Unit and integration tests only. | Not durable. |
| JSON files (like the Knowledge registry) | Zero dependencies. | Weak concurrency and no transaction across decision and outbox. |
| MongoDB | Already used elsewhere in the org. | The org is moving off it; no reason to start here. |
| A Shokunin statechart entity per item | Durable transitions, per-entity lock and Postgres for free; the same engine Hoshin is moving to. | Pulls a workflow engine into the host for a six-state lifecycle; see the open questions. |

**Recommendation:** PostgreSQL for any shared host and SQLite for the desktop and development, both through one EF Core model behind `IGateStore`, with in-memory for tests. Migrations live per provider. The audit table is insert-only (a database trigger in PostgreSQL refuses update and delete). Ids become ULIDs, so they sort by time and never collide across restarts. Effects go through an **outbox** written in the same transaction as the decision, drained by a background dispatcher with backoff; the effect callback gains a timestamp header covered by the signature, a secret becomes mandatory for any external module, and modules deduplicate on the audit id they already receive.

## Who is a person, and desktop sign-in

- The host gets a second authentication scheme next to the cookie: JWT bearer, for agents and service accounts (client credentials) and for the desktop. A caller is a person only on a positive signal: an interactive cookie session, or a bearer token whose configured claim says so (for example `actor_type=human` from an interactive client). A token without the signal is treated as an agent. Agents may submit; only people may decide.
- Every Gate endpoint and `/api/events` requires a signed-in caller. Cookie-authenticated POSTs need an antiforgery header (the shell's transport sends it), on top of `SameSite=Lax`.
- For local development without an identity provider, an explicit `Host:Auth:DevIdentity` (subject, name, groups) signs every request in as that one person. The host refuses to start with it outside the `Development` environment.
- **Desktop.** Two modes, chosen in Settings: **team mode**, where the desktop talks to the team's host and signs in with OIDC authorization code and PKCE through the system browser and a loopback redirect, keeping tokens in the operating system's credential store from the Rust side and forwarding them as bearer tokens; and **personal mode**, where the local sidecar's Gate uses SQLite and the operating system user as the only person, allowed only when the policy says `localOperator: true`. Team mode is the default for any Gate that guards shared work.

## Lining up with Hoshin

Hoshin's human-only decisions map onto the Gate's outcomes without new concepts:

| Hoshin | Gate | Resource type (example) |
| --- | --- | --- |
| `accept` a document | approve | `hoshin-document` |
| approve a built change | approve | `hoshin-change` |
| `decline <reason>` | decline | `hoshin-change` |
| `reject` | reject | `hoshin-document`, `hoshin-change` |
| `reopen <document>` | reopen | `hoshin-document` |

Hoshin.Net PR #27 runs the light track as a Shokunin statechart behind a `Hoshin.Host` sidecar, where people's decisions arrive as events (`draft.accepted`, `draft.rejected`, `reopen`) sent by the Workbench. The bridge is therefore an ordinary Gate module: when a change reaches a waiting state it submits a proposal with Hoshin's evidence (accepted blob ids, test runs, the review document, pull request links), and its effect handler turns the Gate outcome into the matching statechart event. Hoshin stays the authority on the change's state; the Gate is where a person decides. For this to work the effect contract must carry the **outcome** (approve, decline, reject, reopen, withdraw), not only approvals, which this plan adds. The bridge itself waits until PR #27 and its Workbench half are merged.

## Pull requests, in order

| # | Branch | What it does | Depends on |
| --- | --- | --- | --- |
| 1 | `fix/gate-lock-down` | Require sign-in on every Gate endpoint and `/api/events`; fail-closed person check; refuse self-approval; host-enforced decline reason; idempotency scoped to module and submitter; mandatory signing secret for external callbacks plus a signed timestamp; `DevIdentity` for local work; antiforgery on cookie POSTs. Tests for each. Small, no contract change except stricter refusals. | none |
| 2 | `feat/gate-durable-store` | `IGateStore`, EF Core model, PostgreSQL and SQLite providers with migrations, in-memory for tests, ULID ids, insert-only audit, provider chosen by config. A restart test proves items and audit survive. | 1 |
| 3 | `feat/gate-effect-outbox` | Outbox in the decision's transaction, background dispatcher with backoff, `effect_failed` after retries, a "retry effect" action for approvers, effect callback carries `outcome`. | 2 |
| 4 | `feat/gate-policy` | Policy schema, start-up validation, sample policy under `support-example`, rule matching, `minApprovals`, `requiredEvidence`, policy hash in the audit, per-caller `eligibility`, a "waiting for me" filter. | 1 |
| 5 | `feat/gate-evidence-revisions` | `evidence` on proposals, revisions with their own draft hash, decide names a revision (`409` on stale). | 2 |
| 6 | `feat/gate-outcomes` | The lifecycle above: decline back to the submitter, reject, reopen (module may refuse), withdraw; `gate.*` event names for each. | 3, 4, 5 |
| 7 | `feat/gate-inbox-hardened` | The inbox for all of it: evidence panel, revision history, Approve, Decline, Reject and Reopen with reasons, eligibility reasons, "waiting for me", effect status and retry. Fixture mode and screenshots updated; `docs/gate.md` rewritten. | 4, 5, 6 |
| 8 | `feat/desktop-sign-in` | Team mode with OIDC and PKCE through the system browser and bearer forwarding from Rust; personal mode on SQLite gated by `localOperator`. | 1, 2, 4 |
| 9 | later, design first | The Hoshin bridge module, then Catalog admission as the first policy with two approvers. | 6, Hoshin.Net PR #27 |

PRs 1 and 4 can run in parallel with 2. Each host PR ships its own tests and keeps the current inbox working; the inbox catches up in PR 7.

## Open questions

1. **Shokunin for the lifecycle?** The recommendation keeps the six-state lifecycle in the host and makes it shaped like a statechart. Running each Gate item as a Shokunin statechart entity would give durable transitions and one engine with Hoshin, at the cost of a heavier host. Decide before PR 2, because it changes the store.
2. **Which identity provider claim says "person"?** The plan needs one configured claim (or the interactive client id) that only interactive sign-ins carry. Needs confirming against the identity provider the host will use.
3. **Reopening an approved item.** Allowed only when the module accepts a `reopened` effect, as proposed, or never (undo is always a new proposal)?
4. **Two approvers.** Is "two distinct approvers" enough for Catalog admission, or does it need two different groups (for example an owner and a steward)?
5. **Personal mode at all?** A one-person Gate on the desktop is useful for solo work, but it may be clearer to require team mode for anything gated.
6. **Retention.** How long are decided items and audit kept, and is export to the owning team's audit store needed (the repository rule says audit records belong to the teams that own them)?
7. **Visibility.** Should everyone signed in see every item, or only items their groups may decide or submitted?
