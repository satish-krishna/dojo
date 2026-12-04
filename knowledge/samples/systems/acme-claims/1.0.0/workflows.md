# Workflows (v1.0.0)

```mermaid
flowchart LR
    A[Submit Claim] --> B[Verify Invoice in Billing]
    B --> C{Billing Credit Needed?}
    C -- Yes --> D[Send Approved Credit Request to Billing]
    D --> E[Wait for Refund Webhook]
    E --> F[Close Claim]
    C -- No --> F
```
