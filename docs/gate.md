# Gate inbox

Status: implemented in the white-labelled Angular shell as the built-in `gate` module, over the existing `.NET 10` Dojo host Gate API (`/api/gate/submissions`). The Gate is where every save waits until a named person decides. Modules never write directly: they send a proposal through `DOJO_GATED_SAVE`, the host records it, and only after a person approves does the host dispatch the signed effect back to the module that owns the change.

The word for the Gate, for the person who decides and the module label all come from the deployment's brand bundle. The default bundle calls them Gate and Approver; the sample support bundle calls them Reviews and Reviewer. The screen code names neither.

## What the inbox shows

- **The inbox** (`/gate`): every proposal, newest first, filtered to Waiting, Decided or All, with who sent it, when, and its status.
- **One proposal** (`/gate/<item id>`): its title and summary, what it changes (action, resource type and id), the module it came from, who sent it and when, its draft reference and context references, the revision it is on, the entity it belongs to when it has a parent, where an approved change was sent, a preview of the change, its evidence, its revisions, and its audit trail.
- **The decision**: a comment and three buttons. Approve lets the module apply the change, Send back declines it so the sender can revise it, and Reject stops it. A comment is optional when approving and required otherwise, so the sender always learns why. Approve stays off while the Gate policy still waits for a kind of evidence the current revision lacks, and the form says which. Every decision carries the revision the person is looking at, so if the sender revised the proposal in the meantime the host refuses it (409) and the inbox shows why.
- **After a decision**: a proposal that was sent back or rejected shows the decider's comment and a Reopen button, which needs a reason and puts it back in the inbox unchanged. While an approved change is on its way the item shows Applying. If delivering it failed after every automatic retry, the item shows the error and a Retry button, and it counts as waiting, because it needs the person again. Withdraw belongs to the sender and has no button here.
- **Evidence and revisions**: the evidence kinds the policy asks for, each marked Attached or Missing, then every piece of evidence with its kind, summary and hash. A reference is a link only when it is an http or https address, and it opens in a new tab with no referrer. When a proposal has more than one revision, they are listed newest first with who sent each and why.

The preview renders each format a module can send in `DojoGatePreview`: `markdown` through the shell's XSS-safe Markdown renderer, `diff` as a table marking added, removed and hunk lines, and `key-value` as a field and value table.

![Gate inbox in the default dark brand, filtered to waiting proposals](assets/gate-inbox-dojo-dark.png)

![A waiting proposal with a Markdown preview, the decision form and the audit trail](assets/gate-item-markdown-dark.png)

![The same build under the sample support brand, showing a diff preview under its own words for the Gate](assets/gate-item-diff-support-light.png)

![Sending back without a comment is refused by the form before anything reaches the host](assets/gate-decline-needs-comment-dark.png)

![A proposal whose required evidence is missing: Approve is off and the Evidence card marks the gap](assets/gate-item-missing-evidence-dark.png)

![An approved change that failed to apply, with the error, the Retry button and two revisions](assets/gate-item-effect-failed-dark.png)

![A decided proposal with a key-value preview, the decider's comment, and the effect recorded in the audit trail](assets/gate-item-decided-dark.png)

## How it fits together

```mermaid
sequenceDiagram
    participant M as Module (for example Knowledge)
    participant S as Shell DOJO_GATED_SAVE
    participant H as Dojo.Host Gate API
    participant R as SSE relay /api/events
    participant I as Gate inbox
    participant P as Person
    M->>S: submit(proposal)
    S->>H: POST /api/gate/submissions
    H-->>R: gate.submission.created
    R-->>I: event on DOJO_EVENT_BUS, inbox refreshes
    P->>I: Approve or Decline with a comment
    I->>H: POST /api/gate/submissions/{id}/decide
    H-->>R: gate.decision.recorded
    H->>M: signed effect, retried (approve only)
    H-->>R: gate.effect.applied or gate.effect.failed
    R-->>I: inbox and notifications update
```

## The lifecycle

Each proposal is a `dojo-gate-submission` entity on the embedded workflow engine, and version 2 of that statechart (`host/Dojo.Host/Shokunin/ShokuninGateStore.cs`) is the lifecycle. The same table drives the in-memory store (`GateLifecycle`, `host/Dojo.Host/Gate/`).

```mermaid
stateDiagram-v2
    [*] --> awaiting_approval : submit
    awaiting_approval --> applying : approve
    awaiting_approval --> declined : decline with reason
    awaiting_approval --> rejected : reject with reason
    awaiting_approval --> withdrawn : withdraw by submitter
    declined --> awaiting_approval : revise by submitter
    declined --> awaiting_approval : reopen with reason
    rejected --> awaiting_approval : reopen with reason
    applying --> applied : change delivered
    applying --> effect_failed : retries used up
    effect_failed --> applying : retry
    applied --> [*]
    withdrawn --> [*]
```

- **Decline** sends a proposal back and **reject** stops it; both need a reason. **Reopen** brings either back to waiting, with a reason, and clears the earlier decision. Only the person may approve, decline, reject, reopen or retry; whoever submitted a proposal (or the person) may withdraw it while it waits.
- **Applying** delivers the approved change as the state's activity, the platform workflow `dojo-gate-apply-effect`: one attempt, then `Host:Gate:EffectMaxRetries` retries (default 3) `Host:Gate:EffectRetryInterval` apart (default 5 seconds). A change that still fails moves the item to `effect_failed` with the last error, where it waits for the person to retry. A proposal whose module takes no effects is applied as soon as it is approved. The decision's response says `applying`; `gate.effect.applied` or `gate.effect.failed` follows on the event relay.
- **Events carry only what they add** (the decision, the reason, the actor), never the whole record, and each is sent against the state the host read, so a move that lost a race is refused with `409` instead of applied twice. The audit trail is the engine's append-only transition log, with each reason and name beside it.
- **Idempotency is the store's**: an item's id is derived from its idempotency key, so the engine refuses a second item for the same key, across restarts. Reusing a key for a different draft is `409`.
- **Platform names are reserved**: no definition sent to the engine's route or staged as a draft may declare a `dojo-` entity type, or name a `dojo-` activity or step, so nothing can reach the Gate's effect without an approval. The effect step itself delivers nothing unless the item is a Gate item in `applying` with an approval.
- **Revisions**: a proposal that was sent back takes a new revision from whoever submitted it (or the person) through `POST .../{id}/revise`: a new draft reference and hash, and optionally a new summary, preview, evidence and a note. The item returns to waiting on revision n+1, the earlier decision is cleared, and every revision stays on the record (`revisions`).
- **Decisions are bound to a revision**: a decision may name the revision the person looked at (`revision` in the decide request) and is refused with `409` when the item has moved on. An approval is always checked against the revision the evidence policy was checked on, and the effect the module receives names the approved revision with its draft reference and hash.
- **Items filed under version 1** finish on it: approve or decline only, with the change delivered once, inline.
- **A remote engine**: when `Host:Shokunin:Mode` is `Remote`, the host refuses to start unless `Host:Gate:AllowInMemoryStore` is `true`, in which case the Gate is kept in memory and lost when the host stops.

## Gate items that belong to an entity

A proposal may name `parentId`: an entity on the embedded engine that the proposal belongs to. The Gate item is then that entity's child, so the entity's own statechart can wait for the person without any bridge code: the engine sends the parent `child.changed` whenever the Gate item moves, and the parent's guards read the live rollup, for example `children.byType."dojo-gate-submission".byState.applied`. Wait for `applied` rather than approval alone, so the parent moves on only once the change is delivered. `host/samples/gated-request.sample.statechart.json` is a marked sample parent that moves to `approved` when its Gate child is applied and to `stopped` when one is rejected or withdrawn. Agent catalog admission is the first real parent ([docs/catalog.md](catalog.md)): an entry that has several Gate children over its life records the child counts when it starts waiting and compares against them, so an old applied or rejected item never moves it.

- The parent must exist and must not be a Gate item; the same idempotency key under a different parent is a different proposal (`409`).
- `GET /api/gate/submissions?parentId=<id>` lists an entity's Gate items.
- Agents may file Gate items under an entity, as they may file any proposal; only the person decides them, and Gate items stay off-limits on the engine's own route.
- The in-memory store (a remote engine) refuses `parentId`.

## Evidence and the Gate policy

A proposal and each revision may carry `evidence`: a list of `{ kind, label, uri, hash, summary }`. Kinds are open lowercase slugs (`test-run`, `review`, `diff`, `run-transcript`, `document`, `pull-request`); the Gate keeps the reference and hash, never the artifact, and refuses a kind that is not a slug, an evidence item without a label, or a link that is not an absolute URI.

The Gate policy is deployment data, read from `Host:Gate:PolicyPath` and shaped by `host/schemas/gate-policy.schema.json`. Each rule names a module, resource type and action (absent or `*` matches any) and the evidence kinds they need; every matching rule adds its kinds. Each record reports `requiredEvidence` and `missingEvidence`, and approve is refused with `409` while anything is missing, so the agent revises with the evidence rather than the person approving without it. With no policy file nothing is required. An invalid file stops the host at start-up. `host/samples/gate-policy.sample.json` is a marked sample. The format leaves room for the later multi-user phase to add approvers and quorums to the same rules.

## Contracts

- **Host API**: `POST /api/gate/submissions`, `GET /api/gate/submissions` (newest first; optional `state`, `limit` up to 500 and `after`, with the next page's cursor in the `X-Dojo-Next-Cursor` header), `GET /api/gate/submissions/{id}`, `POST .../{id}/decide` (`approve`, `decline`, `reject` or `reopen`, with `comment`), `POST .../{id}/withdraw`, `POST .../{id}/revise` and `POST .../{id}/retry-effect`.
- **Operations** (`shell/src/app/contracts/operations.ts`): `gate.list`, `gate.get`, `gate.decide` and `gate.retryEffect`, beside the existing `gate.submit`. Each has an HTTP route and a Tauri command in `registry.ts`, and the desktop wrapper forwards `gate_list`, `gate_get`, `gate_decide` and `gate_retry_effect` to the sidecar host.
- **Facades**: `GateOperations` keeps only `submit`, because `DOJO_GATED_SAVE` needs it on every page. `GateInboxOperations` (`shell/src/app/modules/gate/`) holds the reads and the decision and loads only with the inbox.
- **Lazy loading**: the module lives in `shell/src/app/modules/gate/` and the shell reaches it only through its dynamic import in `BUILT_IN_MODULES` (`shell/src/app/module-page/built-in-modules.ts`). The `lazy/no-eager-module-import` lint rule and `check:bundles` fail the build if any module is imported eagerly.
- **Shell contract**: the inbox uses `DOJO_BRAND` for its words, `DOJO_AUTH` to know whether someone is signed in, `DOJO_NAV` for its breadcrumb, Refresh command and the `gate-item` navigation intent, and `DOJO_EVENT_BUS` for live updates. It subscribes to `gate.*`, which the shell's SSE relay fills from the host.
- **Routes**: `/:module/:itemId` joins `/:module`, so the existing `gate-item` intent (`/gate/<id>`) now lands on a real screen.

## Who may decide

The host is the authority: agents propose, and only the person decides. The inbox only mirrors that: against a live host, the buttons stay off until the person is recognized, and a refusal from the host is shown in place.

- **On the desktop (no identity provider)**, the desktop app makes a new secret each time it starts, hands it to its bundled host over standard input (never the environment or the disk), and attaches it to every request it forwards from the window, including the workflow modules' engine calls through its `sidecar_fetch` command. A request with the secret is the person (`user:local`). Any other local caller, such as an agent on the same machine, is `agent:local`: it may read and submit proposals, and it may not decide, publish definitions, create entities or send commands. `LocalActorAuthenticationHandler` (`host/Dojo.Host/Identity/`) makes that call.
- **With an identity provider**, a signed-in person may decide, and any caller whose `actor_type` claim is `agent` is refused.
- **For browser development**, `Host:Auth:DevIdentity` stands in for the person; the host refuses to start with it outside the `Development` environment.
- **One door.** The Gate's records can change only through the Gate. The engine's own API refuses, whoever calls, to create or command anything whose definition id or entity type starts with `dojo-`, to publish or deprecate such a definition, or to publish a definition that declares such an entity type under another id (`PlatformEntityGuard`). Declining needs a reason, and the host enforces it, not only the form.

The secret is a guardrail between the person's window and agents on the same machine, not a sandbox: an agent running as the same operating-system user with intent to defeat it needs operating-system isolation to stop it. In embedded workflow engine mode (the default), Gate submissions and audit trails persist durably as `dojo-gate-submission` statechart entities in Shokunin (`ShokuninGateStore`, see [docs/workflows.md](workflows.md)); remote-only hosts fall back to in-memory storage. Dojo is single-person for now; named per-stage approvers and quorums belong to a later multi-user phase.

## Sample fixture mode

When no host answers (static previews and the shell's browser gates), the inbox shows four clearly marked fictional proposals (one waiting on evidence, one with evidence attached, one whose change failed to apply after a revision, and one applied) from a generic support desk and lets you decide, reopen and retry them in memory, with a banner saying so. As soon as a host has answered once, nothing is faked: a failed decision shows its error.

## Tests

- `shell/src/app/modules/gate/gate-inbox/gate-inbox.spec.ts` runs the inbox under `@satish-krishna/dojo-module-harness` with both sample brands: the list and filters, navigation through `DOJO_NAV`, each preview format, the comment-required rule, an approval and its audit entry, a rejection and a reopen, Approve held for missing evidence, evidence links, a retry of a failed change and the revision list, the revision sent with a decision and a stale-revision refusal, the signed-out state and a host refusal, and a refresh driven by a `gate.*` bus event.
- `npm run check:boot -- --route gate/<id>` renders item pages; the default boot and responsive gates already cover `/gate`.
