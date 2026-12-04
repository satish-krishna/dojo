# Constraints and Known Gaps (v1.0.0)

- **Partial line-item refund (`gap.acme-billing.partial-refund`):** Cannot refund individual line items without voiding and reissuing the full invoice.
- **Split payment across multiple cards (`gap.acme-billing.split-tender`):** Invoices accept only a single payment instrument.
- **Single currency:** USD only.
