# The first system Dojo builds

Dojo proves itself by building a real system: the CIO's failed payment recovery and non-pay cancel pilot. The pilot is the **product**, not a workflow Dojo runs. Its document is the intent for a change that goes through Dojo's software change workflow, gate by gate.

Source document: [use-cases/failed-payment-recovery-pilot.pdf](use-cases/failed-payment-recovery-pilot.pdf) ("Failed Payment Recovery & Non-Pay Cancel: First Agentic Pilot", November 28, 2026).

## The pilot in brief

A personal-lines insurer's agent owns a failed premium payment from the decline to a posted payment: classify the decline, retry or reach out, hold the conversation, and hand the customer to a hosted payment page. A state rules service owned by Compliance, plus approved templates, decides and words every cancellation notice.

The hard lines: the agent never sees card data, never decides or words a cancellation notice, and never gives coverage advice. The pilot moves through four phases, each with a gate: 0 baseline and shadow (nothing customer-facing; drafts compared against specialist decisions), 1 co-pilot, 2 supervised autonomy, 3 expand. The recommended start is renewal and installment failures on one direct-to-consumer product in two or three states with simple rules.

## How it maps onto Dojo

Decided November 28, 2026: at Dojo's first rollout, this pilot is the first system Dojo must build, and Dojo must have everything ready for it.

```mermaid
flowchart LR
    I[Intent<br/>the CIO's pilot document<br/>accepted by the business owner] --> S[Specification<br/>Compliance accepts anything touching<br/>notices, state rules or messaging]
    S --> P[Plan]
    P --> B[Build<br/>tests proven to fail, then pass]
    B --> R[Review<br/>compliance reviewer and security reviewer<br/>check against the pilot's guardrails]
    R --> A{Named approver}
    A --> X[Published change]
```

- **What Dojo needs ready:** the software change workflow; reviewer agents for compliance and security that check every step against the pilot's guardrails; a workspace for the new system; its first change; and a rollout that builds the Phase 0 shadow slice.
- **Exit test:** the pilot's shadow phase is built through every gate, and the audit trail shows who accepted each step, on what evidence.
- **No live customer data** is needed to build it.

## Open questions

These belong to the CIO and the pilot's owners, and do not block preparing Dojo: who owns the build and accepts its intent, who in Compliance accepts its specifications, the target repository, stack and hosting, the test environments, and the first slice. The pilot document lists its own open questions on product, states, volumes, rule storage, gateway support, consent and voice.

## Where its data lives

Not here. This repository holds the Dojo system. The pilot's domain knowledge (state rule records, templates, standards) and the code of the system being built live in their own repositories and stores, owned by their teams.
