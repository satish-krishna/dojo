# Workflows (v1.0.0)

```mermaid
flowchart LR
    A[Create Invoice] --> B[Send to Customer]
    B --> C[Card Payment Settled]
    C --> D{Refund Requested?}
    D -- Within 60 days --> E[Full Refund Processed]
    D -- Over 60 days --> F[Manual Exception]
```
