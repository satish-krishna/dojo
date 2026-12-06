# Agent catalog

Status: the entry format and admission are implemented in the `.NET 10` Dojo host (`host/Dojo.Host/Catalog/`), on the embedded workflow engine and the Gate. The catalog's read screens in the shell come next; until then the catalog is reached through its API and every proposal shows up in the Gate inbox like any other.

The catalog is the register of every agent Dojo may run. An agent is a list of skills and MCP servers, each pinned to where it comes from, and someone who answers for it. An agent enters the catalog, changes in it or leaves it only when the person approves the change through the Gate, with the evidence the Gate policy asks for.

## Where the catalog lives

The catalog is data, not a service. It is a folder, usually a clone of the deployment's catalog repository, that `Host:AgentCatalog:Path` names. It holds one JSON file per agent: `entries/<id>.json` for admitted agents and `retired/<id>.json` for retired ones. Each file follows `host/schemas/catalog-entry.schema.json`. The desktop app keeps its catalog under its app data folder (`agent-catalog/`).

The host reads the folder at every request and writes it only from the Gate's effect, after the person has approved. A write replaces the file whole, so a reader never sees half an entry. Committing and pushing the folder to its repository is left to the deployment; pulling a catalog repository the way the Knowledge Base pulls its upstream comes later.

`host/samples/agent-catalog/` is a fictional sample with one entry.

## An entry

| Field | Required | What it holds |
| --- | --- | --- |
| `schemaVersion` | yes | `1` |
| `id` | yes | Lowercase words joined by hyphens, at most 64 characters; the file name without `.json`. |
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

- **Propose**: `POST /api/catalog/entries/{id}/proposals` with `action` (`admit`, `update` or `retire`), the whole `entry` for admit and update, an optional `note`, and `evidence`. Agents and the person may both propose. The answer (202) carries the entry's view and the new Gate item. Admit becomes a Gate `create`, update an `update` with a line diff of the entry file as its preview, and retire a `delete`. An admit preview lists each skill and MCP server with its source, pin, allowed tools and needed variables, and the Gate item's context names every source.
- **Decide**: in the Gate inbox, as for every proposal. Only the person decides. Approving runs the Gate's `applying` state, whose effect writes the folder. The entity then moves on because its guard sees one more applied child than when it started waiting. Rejecting or withdrawing sends it back where it was, by the same count of closed children.
- **Send back and revise**: when the person sends a proposal back, proposing the same action again files a new revision of the same Gate item rather than a new one. The entity's draft is replaced, and a decision on the old revision is refused as stale.
- **One change at a time**: while an entry waits, another proposal for it is refused (409), unless its Gate item was sent back.
- **Adoption**: an agent already in the folder (committed by hand) is adopted as admitted or retired the first time a change is proposed for it, so the folder and the engine agree.
- **A closed proposal cannot come back**: the effect checks that the entry still waits on exactly the approved draft. If the person reopens and approves a Gate item that was rejected, or one whose entry has since moved on, the effect fails with a message saying so, the Gate item shows Change failed, and the catalog is unchanged.

The sample Gate policy (`host/samples/gate-policy.sample.json`) asks for `evals` and `owner-signoff` evidence before an agent is admitted or updated; Approve stays off in the inbox until both are attached.

## Screens

The catalog module (`/catalog`) lists every agent with its version, what it is made of, its owner and where its admission stands, filtered by All, Admitted, Waiting or Retired.

![Agent catalog list with sample agents in each status](assets/catalog-list-dark.png)

An agent's page (`/catalog/<id>`) shows its skills, each pinned, and its MCP servers with the tools this agent may call on each and the environment variables a server needs (names only). A change the agent waits on shows beside them with a link to its Gate item, and the history below lists every Gate item filed under the agent (`GET /api/gate/submissions?parentId=dojo-catalog-<id>`), newest first, each linking to the Gate inbox.

![An agent waiting on an update, with its skills, MCP servers and history](assets/catalog-agent-change-pending-dark.png)

An agent that is not admitted yet is described from the entry it was proposed with. Labels come from the brand, so the support sample calls the module Assistants and the Gate Reviews.

![A proposed agent in the support sample brand](assets/catalog-agent-proposed-support-light.png)

### Proposing a change

The person proposes from the same screens, and agents through the same API. **Propose a new agent** on the list, and **Propose an update**, **Propose retirement** or **Propose re-admission** on an agent's page, open a form with the entry as JSON (prefilled from the current entry, or a placeholder for a new agent), a note, and the evidence, one piece per line as `kind | label | link`. Sending it calls `POST /api/catalog/entries/{id}/proposals`; the host files the Gate item and the page links to it. Retiring needs a note. While a change waits nothing more can be proposed, except a revision of one the Gate sent back, which goes to the same Gate item. The form checks only that the entry is a JSON object with an id and at least one skill or MCP server; the host checks the rest and its refusal is shown as it comes back.

![Proposing an update: the entry as JSON, a note and the evidence](assets/catalog-propose-update-dark.png)

![A proposal sent: the agent waits on it, with a link to the Gate item](assets/catalog-proposal-sent-dark.png)

Without a host the screens fall back to clearly marked sample agents so previews and the browser gates still render, and a proposal there stays in memory.

## Who can change what

- Agents may read the catalog and propose changes. Only the person at the desktop decides (see [docs/gate.md](gate.md)).
- The `dojo-` prefix is reserved for the platform: nobody, the person included, can create an engine entity with a `dojo-` type or id, or send commands to one, through the engine's own API. So the entity cannot be moved and its id cannot be taken outside the catalog API.
- The folder is written by the Gate's effect only. An external module may take over the `catalog` module id through `Host:ModuleBackends`, in which case it receives the signed effect instead.

## API

| Method and path | What it does |
| --- | --- |
| `GET /api/catalog/entries` | `{ available, reason, entries }`: every agent in the folder or with an admission entity, with its status, entry, pending change and latest Gate item. `available` is false when there is no catalog folder or no embedded engine. |
| `GET /api/catalog/entries/{id}` | One entry's view, or 404. |
| `POST /api/catalog/entries/{id}/proposals` | Proposes `admit`, `update` or `retire`, as above. 400 for an invalid entry, 409 when the entry's status does not allow the action or it already waits, 503 when admission is unavailable. |

Events: `catalog.entry.changed` on the event bus after a change is written, beside the Gate's own `gate.*` events.

## Tests

`host/Dojo.Host.Tests/CatalogAdmissionTests.cs` runs the whole flow on the embedded engine:
- admit, a rejected update, a sent-back update revised and approved, and a retire;
- adoption of a sample entry already in the folder;
- the evidence policy holding Approve;
- a reopened, stale approval failing its effect;
- refusals of bad entries and of engine-route bypasses.

## Next

- Pulling the catalog repository from its upstream.
- The runner starting only what the catalog lists, at the version listed.
