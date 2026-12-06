# Dojo at a glance

Agents do the work. Named people make the decisions. Dojo is a network of AI agents in which every piece of work passes through gates. An agent brings the skills for a role, the domain team supplies the knowledge, and the workflow sets the evidence required and who signs off.

The printable one-page version is [assets/dojo-at-a-glance.pdf](assets/dojo-at-a-glance.pdf). The diagram below carries the same content.

```mermaid
flowchart TB
    ADM["Admission gate<br/>admits each agent and workflow version once its evals pass and its owner signs off, or from a trusted catalog repository"]
    CAT["Catalog (versioned data)<br/>register of admitted agents and workflow versions, with owners and security profiles;<br/>every change is recorded, whether approved at the gate or pulled from the trusted repository"]
    ADM -- writes --> CAT

    subgraph inputs[" "]
        direction LR
        ROLE["ROLE: knows how<br/>Agent package<br/>stamped from one template, skills for one role,<br/>tool allowlist (read, draft or write),<br/>guards a role author cannot remove, evals<br/><i>owned by the gatekeeper</i>"]
        CTX["CONTEXT: says what<br/>Domain knowledge<br/>standards, policies, code, history,<br/>handed to the agent at run time,<br/>changes without rebuilding agents<br/><i>owned by each domain team</i>"]
        GATE["GATE: decides whether<br/>Workflow definition<br/>stages and the evidence each needs,<br/>named approvers, versioned data,<br/>a run keeps its version<br/><i>owned by the workflow owner</i>"]
    end

    CAT --> ROLE
    CAT --> GATE

    RUN["Runner (decides nothing)<br/>asks the workflow what comes next: work for an agent, a decision for a person, or finished.<br/>Starts a fresh, isolated session per unit of work with only that agent's tools."]
    ROLE --> RUN
    CTX --> RUN
    GATE --> RUN

    WORK["Agent works<br/>one unit of work, inside its scope"]
    EVID["Evidence checks<br/>automatic and read-only, all must pass"]
    APPR{"Named approver<br/>a person decides, never a model"}
    EFF["Effects<br/>publish, merge, send, only after approval"]

    RUN -- starts a session --> WORK
    RUN -- routes the decision to a person --> APPR
    WORK --> EVID --> APPR
    APPR -- approve --> EFF
    EVID -- a failed check sends the work back --> WORK
    APPR -- a decline sends the work back --> WORK

    AUD["Audit trail<br/>every stage, check result and decision is recorded with who and when"]
    EFF --> AUD
```

| | |
| --- | --- |
| **The agent knows how** | A packaged set of skills and tools for one role, the same shape every time. |
| **The context says what** | Domain knowledge supplied at run time by the team that owns it. |
| **The gate decides whether** | Evidence first, then a named person. Nothing leaves the network before that. |

Concept, first version, November 2026. Tool-neutral by design: any agent runtime or model can sit behind it.
