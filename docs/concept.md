# Dojo: a gated agent network

The concept the system is built from.

## Summary

Dojo is a network of AI agents that do real work, where every piece of work passes through gates and every decision belongs to a named person. Agents prepare, draft, check and execute. People decide.

An agent in Dojo is a packaged set of skills and tools for one role, such as a code reviewer, a release coordinator or a policy analyst. It carries no knowledge of its own. The domain knowledge for a task is handed to it as context when it runs, so the same agent can serve many teams.

## Why

AI assistants are mostly used one person and one chat window at a time. That gets individual speed, but leaves no consistent answer to four questions.

- **Who decided?** A model's output can reach a repository, a customer or a system without a named person accepting it.
- **On what evidence?** There is no standard record of what was checked before a result was accepted.
- **With what access?** Each person wires up their own tools, so what an AI can read or change varies by who is using it.
- **Can we repeat it?** Good practice lives in individual prompts, not in something that is owned, versioned and improved.

Dojo answers these by making the gate, not the model, the unit of control. Models get better and cheaper every few months. The gates, the evidence they require and the people who approve are what lasts.

## The core idea: role, context, gate

Every piece of work in Dojo is the product of three separate things, each owned by someone different.

| Part | What it is | Who owns it | How often it changes |
| --- | --- | --- | --- |
| Role (the agent) | The skills, tools and limits for one kind of job | The gatekeeper, through the agent template | Rarely, by versioned release |
| Context (domain knowledge) | The policies, standards, code and history a task needs | The team whose domain it is | Continuously, as the domain changes |
| Gate (the workflow) | The stages, the evidence each stage must produce, and who approves | The business owner of the outcome | When the process changes, by versioned release |

Keeping these apart is the point. A reviewer agent does not need to be rebuilt for each team; it is pointed at that team's standards. A team can tighten its standards without touching the agent. And neither can loosen a gate that the process owner has set.

In short: **the agent knows how, the context says what, and the gate decides whether.**

## Cookie cutter agents

Every agent is stamped from one template, so every agent has the same shape and the same safety features. A new role is a new set of skills inside a familiar package, not a new system.

Each agent package contains six things:

1. **Manifest.** The role's name, version, owner and purpose.
2. **Skills.** The written procedures the agent follows for its job.
3. **Tool allowlist.** The only tools and systems it may use, and whether each is read, draft or write.
4. **Context pointers.** Where to find the domain knowledge it needs, rather than a copy of it.
5. **Guards.** Checks owned by the template, not the role, that stop the agent acting outside its scope. A role author cannot remove them.
6. **Evals.** Test cases the agent must pass before it is admitted to the network, and again on each new version.

Because the guards and the packaging come from the template, a fix made once reaches every agent. Because the evals travel with the agent, a new version cannot be admitted on someone's word that it still works.

## Every workflow is gated

A workflow is a series of stages, and nothing moves from one stage to the next without passing a gate. A gate has two parts: evidence checks, which are automatic, and a decision, which belongs to a named person when the stakes call for it.

```mermaid
flowchart LR
    W[Agent works<br/>one unit of work, inside its scope] --> E[Evidence checks<br/>automatic and read-only, all must pass]
    E --> A{Named approver<br/>a person decides, never a model}
    A -- approve --> F[Effects<br/>publish, merge, send]
    E -- a check fails --> W
    A -- decline --> W
```

Work loops between the agent and the checks until the evidence passes and a person approves; only then does anything leave the network.

- **Stages.** Each stage says what kind of work happens: an agent authors something, an agent executes a step, an agent assesses another's work, a check runs automatically, or a person decides.
- **Evidence checks.** Before a gate opens, the evidence the stage promised must exist and pass. For a code change that means tests that failed before the change and pass after it. For a policy draft it might mean every clause traced to a source. Checks are read-only and cannot change what they judge.
- **Named approvers.** Accept, approve, decline and reject are human-only actions. A model can recommend; it cannot approve, and a request that appears to come from a person but was written by a model is refused.
- **Audit trail.** Every stage, check result and decision is recorded with who, what and when, so any outcome can be traced back to the evidence and the person who accepted it.
- **No side effects before the decision.** An agent may read and draft freely within its scope. Anything that changes the outside world, such as publishing, merging or sending, happens only after the deciding gate.

**Workflows are versioned data, not code.** A workflow is a definition that can be reviewed, diffed and approved like any policy document. A run is pinned to the version it started on, so changing a workflow never changes the rules for work already in flight. Adding a new kind of work means writing a new definition, not commissioning new software.

**One agent, many workflows.** A single reviewer agent can serve the code change workflow, the policy review workflow and the release workflow. Each workflow decides where review sits, what evidence it needs and who signs off after it.

## The catalog: what is allowed to run

The catalog is the single register of every admitted agent and workflow version: what the team has reviewed, who owns it and how it was let in. It records trust; it does not fence the runner, which can run any agent it is given.

Each entry records:

- **What it is.** An agent package or a workflow definition, with its exact version.
- **Who owns it.** The named owner accountable for it.
- **Its security profile.** The tools and systems it may use and at what level (read, draft or write), and how strictly its work must be isolated.
- **Its admission record.** The evals it passed, who reviewed it and who signed off.

The catalog is versioned data, not a separate service. Adding, upgrading or retiring an entry goes through the gate, with evidence and sign-off, or comes from a catalog repository whose own review the person trusts; either way it leaves an audit trail.

## The runner: does the work, decides nothing

A runner is the piece that puts agents to work. It asks the workflow what comes next, and gets back one of three answers: work for an agent, a decision for a person, or finished.

- **Work for an agent.** The runner starts a fresh session for that one unit of work, in an isolated copy of what the work may touch, with only the tools the agent's package allows. When the work is done the session ends, and its result is submitted back to the workflow for checking. No memory carries over between units of work except what the workflow records.
- **A decision for a person.** The runner routes it to the named approver and waits. It never answers on anyone's behalf.
- **Finished.** The workflow has published its result, or a person has stopped it.

The runner holds no rules of its own. It cannot skip a stage, loosen a check or pick an approver, because those live in the workflow definition. That keeps it small, replaceable and easy to audit: if the runner is swapped for another, the gates do not change.

## Who owns what

Dojo separates the people who build agents, the people who own outcomes and the person who keeps the network honest.

| Role | Owns | Can | Cannot |
| --- | --- | --- | --- |
| Gatekeeper | The agent template, the admission rules, the audit trail | Admit or retire agents and workflow versions | Approve business outcomes on a team's behalf |
| Workflow owner | One workflow and its gates | Set stages, evidence and approvers for that workflow | Bypass the template's guards |
| Approver | Decisions at the gates they are named on | Accept, approve, decline, reject, reopen | Delegate a decision to an agent |
| Role author | An agent's skills and context pointers | Propose new agent versions | Admit their own agent, or remove guards |
| Domain team | Their context: standards, policies, code | Change what agents are told about their domain | Change the gate that judges the result |

**Admission** is itself a gated workflow. A new agent or workflow version enters the catalog when its evals pass, the gatekeeper has reviewed it, and its owner has signed off. A team that already reviews its agents in a catalog repository of its own can be trusted instead: the gatekeeper names that repository once, and its changes are pulled in with the file and revision each came from.

## Roadmap and open questions

Dojo grows one gated workflow at a time, each phase starting only when the last one's exit test is met.

1. **Prove the gate on software changes.** One workflow: intent, specification, plan, build with tests proven to fail then pass, review, human approval, publish. Exit when real changes have gone end to end with a real model and the audit trail answers "who decided, on what evidence" for each.
2. **Make workflows data.** Express that same software workflow as a versioned definition, and show it behaves identically to the first. Exit when a second definition can be added without new code.
3. **Build a real system with it.** Pick a real system and build it through Dojo, with its brief as the intent. Agents write the specification, plan, code and reviews; specialist reviewer agents (for example security) check every step against the system's guardrails; a person accepts the intent and each specification. Exit when the system's first slice is built through every gate and the audit trail shows who accepted each step, on what evidence.
4. **Open admission.** Publish the agent template and the admission workflow so others can propose roles. Exit when a role written by someone else is admitted through the gate.

**Open questions**

- How strictly must each unit of work be isolated: a separate copy on a shared machine, or a separate machine per unit?
- Which external systems may agents write to after a deciding gate, and who approves adding one?
- What should the audit trail be retained for, and who may read it?

## Related projects

The concept above is tool-neutral. Three of my own projects informed it.

1. **Hoshin.Net** is a .NET engine that gates software changes: intent, specification, plan, build with tests that must fail then pass, review, human approval, then a published pull request. On 28 November 2026 its [harness-neutral driver change](https://github.com/satish-krishna/Hoshin.Net/pull/12) was merged. It gives every host the same five calls and adds a host for the Microsoft Agent Framework; 453 automated tests pass on Linux and Windows. It has **not yet been run with a real model**, and it gates only software change work today: its stages, roles and evidence checks are built in, not yet data.
2. **Shokunin** is a .NET workflow and statechart engine with versioned definitions, parent/child entity hierarchies, pluggable persistence, and an Angular 22 Studio UI. Dojo now embeds Shokunin in-process (or proxies it remotely) to run durable Gate submissions, gated workflow/statechart authoring, entities, and runs (see [docs/workflows.md](workflows.md)); evidence-check step templates, per-gate named approvers, and scoped external-system credentials remain next.
3. **Kata** is a desktop workbench that already drives software changes through the gate above, and is the model for the runner.
