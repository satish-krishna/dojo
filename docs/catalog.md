# Agent catalog

Status: the entry format, admission and upstream pulls are implemented in the `.NET 10` Dojo host (`host/Dojo.Host/Catalog/`), on the embedded workflow engine and the Gate, with screens in the shell's `catalog` module.

The catalog is the register of every agent Dojo may run. An agent is a list of skills and MCP servers, each pinned to where it comes from, and someone who answers for it. An agent enters the catalog, changes in it or leaves it in one of two ways: the person approves a proposed change through the Gate, with the evidence the Gate policy asks for, or a pull copies it from the catalog's upstream, the repository whose own review the person chose to trust (see [Upstream](#upstream)).

## Where the catalog lives

The catalog is data, not a service. It is a folder (`<dataDir>/catalog/`, derived from `Host:DataPath` or overridden by `Host:AgentCatalog:Path`), usually backed by or synced from the deployment's catalog repository. It holds **one subfolder per agent**: `<id>/agent.json` for admitted agents and `retired/<id>/agent.json` for retired ones, alongside any optional local `skills/` or `mcp/` files belonging to that agent. Each `agent.json` follows `host/schemas/catalog-entry.schema.json`. The desktop app keeps its catalog under the user-chosen Dojo data folder (`<dataDir>/catalog/`).

The host reads the folder at every request and writes it only from the Gate's effect, after the person has approved, or from a pull of the upstream. Each manifest write replaces `agent.json` atomically so a reader never sees half an entry, and retiring or re-admitting moves the agent's entire subfolder intact so optional local files travel with it. Committing and pushing the folder to a repository is left to the deployment.

`host/samples/agent-catalog/` is a fictional sample with one agent subfolder (`reply-drafter/agent.json`).

## An entry

| Field | Required | What it holds |
| --- | --- | --- |
| `schemaVersion` | yes | `1` |
| `id` | yes | Lowercase words joined by hyphens, at most 64 characters; matches the agent's subfolder name. |
| `name`, `summary` | yes | What the agent is called and what it does. `description` takes longer Markdown. |
| `version` | yes | Semantic version of the agent's package. |
| `owner.name` | yes | Who answers for the agent; `owner.contact` is optional. |
| `skills` | one of these two | Each skill as `{ name, source, ref, hash }`: its name, where it comes from (a repository path or a marketplace entry), and the tag or commit and content hash it is pinned to. |
| `mcpServers` | one of these two | Each MCP server as `{ name, transport, source, ref, hash, tools, env }`. `transport` is `stdio` (`source` is the package or repository to run) or `http` (`source` is the URL). `tools` is the allowlist of the server's tools this agent may call; leave it out for all of them. `env` names the environment variables the server needs, never their values. |
| `plugin` | no | The Claude Code plugin the agent ships as, when it ships as one, pinned the same way. |
| `tags` | no | Words for reading and searching. |

MCP servers are described inside each agent rather than in a shared list, because two agents may use different tools from the same server. Names are unique within each list, and the catalog never holds a secret.

The entry describes the agent. The proof that it works travels with each proposal as Gate evidence, so it is checked against the policy when the person decides and kept in the Gate's record, not copied into the catalog.

## Admission

Each agent has an engine entity of the platform type `dojo-catalog-entry` (id `dojo-catalog-<entry id>`) that records where it stands. A proposed change is a draft held in that entity's data, with a hash over the action and the canonical entry. The host opens a Gate item for it as the entity's child, and the entity waits on that child.

```mermaid
stateDiagram-v2
    [*] --> unlisted
    unlisted --> proposed : propose admit
    unlisted --> admitted : adopt (already in the folder)
    proposed --> admitted : Gate child applied
    proposed --> unlisted : Gate child rejected or withdrawn
    proposed --> retired : rejected or withdrawn, if it was retired before
    admitted --> change_pending : propose update or retire
    change_pending --> admitted : update applied, or change rejected or withdrawn
    change_pending --> retired : retire applied
    retired --> proposed : propose admit
```

- **Propose**: `POST /api/catalog/entries/{id}/proposals` with `action` (`admit`, `update` or `retire`), the whole `entry` for admit and update, an optional `note`, and `evidence`. Agents and the person may both propose. The answer (202) carries the entry's view and the new Gate item. Admit becomes a Gate `create`, update an `update` with a line diff of `<id>/agent.json` as its preview, and retire a `delete`. An admit preview lists each skill and MCP server with its source, pin, allowed tools and needed variables, and the Gate item's context names every source.
- **Decide**: in the Gate inbox, as for every proposal. Only the person decides. Approving runs the Gate's `applying` state, whose effect writes the folder. The entity then moves on because its guard sees one more applied child than when it started waiting. Rejecting or withdrawing sends it back where it was, by the same count of closed children.
- **Send back and revise**: when the person sends a proposal back, proposing the same action again files a new revision of the same Gate item rather than a new one. The entity's draft is replaced, and a decision on the old revision is refused as stale.
- **One change at a time**: while an entry waits, another proposal for it is refused (409), unless its Gate item was sent back.
- **Adoption**: an agent already in the folder (committed by hand) is adopted as admitted or retired the first time a change is proposed for it, so the folder and the engine agree.
- **A closed proposal cannot come back**: the effect checks that the entry still waits on exactly the approved draft. If the person reopens and approves a Gate item that was rejected, or one whose entry has since moved on, the effect fails with a message saying so, the Gate item shows Change failed, and the catalog is unchanged.

The sample Gate policy (`host/samples/gate-policy.sample.json`) asks for `evals` and `owner-signoff` evidence before an agent is admitted or updated; Approve stays off in the inbox until both are attached.

## Screens

The catalog module (`/catalog`) lists every agent with its version, what it is made of, its owner and where its admission stands, filtered by All, Admitted, Waiting or Retired.

![Agent catalog list with sample agents in each status](assets/catalog-list-dark.png)

An agent's page (`/catalog/<id>`) shows its skills, each pinned, and its MCP servers with the tools this agent may call on each and the environment variables a server needs (names only). A change the agent waits on shows beside them with a link to its Gate item, and the history below lists, newest first, every Gate item filed under the agent (`GET /api/gate/submissions?parentId=dojo-catalog-<id>`), each linking to the Gate inbox, and every change pulled from the upstream, with a link to the upstream file at its revision and the file's sha256.

![An agent waiting on an update, with its skills, MCP servers and history](assets/catalog-agent-change-pending-dark.png)

An agent that is not admitted yet is described from the entry it was proposed with. Labels come from the brand, so the support sample calls the module Assistants and the Gate Reviews.

![A proposed agent in the support sample brand](assets/catalog-agent-proposed-support-light.png)

### Proposing a change

The person proposes from the same screens, and agents through the same API. **Propose a new agent** on the list, and **Propose an update**, **Propose retirement** or **Propose re-admission** on an agent's page, open a form with the entry as JSON (prefilled from the current entry, or a placeholder for a new agent), a note, and the evidence, one piece per line as `kind | label | link`. Sending it calls `POST /api/catalog/entries/{id}/proposals`; the host files the Gate item and the page links to it. Retiring needs a note. While a change waits nothing more can be proposed, except a revision of one the Gate sent back, which goes to the same Gate item. The form checks only that the entry is a JSON object with an id and at least one skill or MCP server; the host checks the rest and its refusal is shown as it comes back.

![Proposing an update: the entry as JSON, a note and the evidence](assets/catalog-propose-update-dark.png)

![A proposal sent: the agent waits on it, with a link to the Gate item](assets/catalog-proposal-sent-dark.png)

Without a host the screens fall back to clearly marked sample agents so previews and the browser gates still render, and a proposal there stays in memory.

## Upstream

A team usually keeps its catalog in a repository of its own, laid out with one subfolder per agent (`<id>/agent.json`, `retired/<id>/agent.json`, and optional `<id>/evidence.json` or `evidence/<id>.json` lists; the upstream reader also remains compatible with legacy flat `entries/<id>.json` and `retired/<id>.json` upstreams). The host's catalog follows it by pull. The person chose the upstream and trusts its own review (its pull requests, owners and evals), so a pull copies each difference straight into the catalog, without a Gate item. What stays is the trail: each pulled change is kept in the agent's history with the file it came from.

- **Where it is.** `upstream.json` in the catalog folder: `type` is `github` (`repository` as owner/name, `ref`, default `main`) or `folder` (`path`, for example a clone the person keeps up to date); `directory` is the catalog's folder inside it; `tokenEnv` names the environment variable holding a token for a private repository, never the token. Only the person can set it (`PUT /api/catalog/upstream`). The GitHub kind resolves the ref to a commit and reads that commit's archive, so a pull is pinned to one revision.
- **What differs.** For each agent the upstream lists: admit it when this catalog does not have it or retired it, update it when the entry differs. For each agent the upstream retired: retire it here if it is admitted. An agent the upstream does not mention is left alone, so local agents stay. An agent that already waits on the same change is skipped silently; one that waits on another change is reported and left. Files that are not valid entries are reported, never used.
- **What a pull does.** For each difference it moves the agent's statechart to where the upstream puts it (`catalog.sync`), writes the file, and announces `catalog.entry.changed`. An agent that waits on a change in the Gate is left alone and reported, because that change is the person's to decide; pull again once it is decided.
- **What the history keeps.** Each pull is recorded in the agent's admission entity (`pulls`, the latest 50; older ones stay in the entity's transition log): the action and version, the source and the revision it was pinned to, the file's link (on GitHub, at that commit) and sha256, the upstream's own evidence for that version, and who pulled it when. `GET /api/catalog/entries/{id}` returns them as `pulls`.
- **Agents recorded before pulls.** An agent whose admission entity was created before this change runs an older version of the platform statechart, which has no `catalog.sync`; a pull reports it and leaves it, and a proposal through the Gate still works for it.

The list page's Upstream card sets the upstream, checks it and pulls the ready changes; the pulled agents are linked from the card and the pull is announced in the notifications.

![The Upstream card after a check: two changes ready to pull and one that waits](assets/catalog-upstream-check-dark.png)

![The Upstream card after a pull: two agents changed, one left because it waits in the Gate](assets/catalog-upstream-pulled-dark.png)

![An agent's history with a pulled update above the Gate item that admitted it](assets/catalog-agent-history-pulled-dark.png)

## Who can change what

- Agents may read the catalog and propose changes. Only the person at the desktop decides (see [docs/gate.md](gate.md)).
- Only the person chooses the upstream. Anyone may run a pull, agents included, because what it copies is fixed by that choice; the history records who pulled.
- The `dojo-` prefix is reserved for the platform: nobody, the person included, can create an engine entity with a `dojo-` type or id, or send commands to one, through the engine's own API. So the entity cannot be moved and its id cannot be taken outside the catalog API.
- The folder is written by the Gate's effect and by upstream pulls only. An external module may take over the `catalog` module id through `Host:ModuleBackends`, in which case it receives the signed effect instead.

## API

| Method and path | What it does |
| --- | --- |
| `GET /api/catalog/entries` | `{ available, reason, entries }`: every agent in the folder or with an admission entity, with its status, entry, pending change and latest Gate item. `available` is false when there is no catalog folder or no embedded engine. |
| `GET /api/catalog/entries/{id}` | One entry's view, or 404. |
| `POST /api/catalog/entries/{id}/proposals` | Proposes `admit`, `update` or `retire`, as above. 400 for an invalid entry, 409 when the entry's status does not allow the action or it already waits, 503 when admission is unavailable. |

| `GET /api/catalog/upstream` | `{ config }`: the upstream, or null. |
| `PUT /api/catalog/upstream` | Sets the upstream. Person only (403 otherwise); 400 for a bad configuration. |
| `POST /api/catalog/upstream/check` | `{ config, source, revision, changes, problems }`: what a pull would change, and what waits. 502 when the upstream cannot be read. |
| `POST /api/catalog/upstream/pull` | Copies the changes in: `{ source, revision, applied, skipped, problems }`. 409 when there is no upstream. |

Events: `catalog.entry.changed` on the event bus after a change is written (from the Gate, or with `pulledFrom` and `revision` from a pull), beside the Gate's own `gate.*` events.

## Tests

`host/Dojo.Host.Tests/CatalogAdmissionTests.cs` runs the whole flow on the embedded engine:
- admit, a rejected update, a sent-back update revised and approved, and a retire;
- adoption of a sample entry already in the folder;
- the evidence policy holding Approve;
- a reopened, stale approval failing its effect;
- refusals of bad entries and of engine-route bypasses.

`host/Dojo.Host.Tests/CatalogUpstreamTests.cs` covers the upstream: a folder upstream checked and pulled straight into the catalog with no Gate item, the pull kept in the agent's history with the file's sha256 and the upstream's evidence, a repeat pull changing nothing, an agent that waits in the Gate reported and left, a retirement and a re-admission by the upstream, the GitHub reader on a fake archive (ref resolved to a commit, the catalog folder inside the repository, the token header), and refused configurations.
