# Capabilities (v1.1.0)

## Invoicing

- **Issue itemized customer invoice** (`cap.acme-billing.invoice-issuance`, Supported): Creates a numbered USD invoice with up to 200 line items and Net-30 due date.

## Refunds

- **Full invoice refund** (`cap.acme-billing.full-refund`, Supported): Refunds 100% of a settled invoice within 90 days back to the original payment card.
- **Partial line-item refund** (`cap.acme-billing.partial-refund`, Supported): Refunds selected line items on a settled invoice up to the remaining balance, maximum 5 partial refunds per invoice.
