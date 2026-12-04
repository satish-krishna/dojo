# Workflows (v1.1.0)

```mermaid
flowchart LR
    A[Create Invoice] --> B[Send to Customer]
    B --> C[Card Payment Settled]
    C --> D{Refund Type?}
    D -- Full within 90d --> E[Full Refund Processed]
    D -- Line-item within 90d --> F[Partial Refund Processed]
    F --> G[Emit Webhook to Claims]
```
