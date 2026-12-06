# Samples

Clearly marked fictional examples of deployment data the host reads. They are not used unless a deployment points at them; for example `Host:Gate:PolicyPath` can name `gate-policy.sample.json` to try the evidence policy (`docs/gate.md`).

`gated-request.sample.statechart.json` is a fictional parent statechart that waits for a Gate item filed as its child (`parentId` on the proposal): it moves to `approved` once the Gate item is applied, and to `stopped` if it is rejected or withdrawn.

`agent-catalog/` is a fictional agent catalog folder with one admitted entry (`entries/reply-drafter.json`, format `host/schemas/catalog-entry.schema.json`). Point `Host:AgentCatalog:Path` at a copy of it to try catalog admission (`docs/catalog.md`). The sample policy asks for `evals` and `owner-signoff` evidence before an agent is admitted or updated.
