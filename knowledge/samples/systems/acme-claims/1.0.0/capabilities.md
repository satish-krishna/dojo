# Capabilities (v1.0.0)

## Intake

- **Submit customer claim with evidence** (`cap.acme-claims.intake`, Supported): Logs a claim with Customer ID, optional Invoice ID, and up to 5 attachments (10 MB each).

## Verification

- **Automatic invoice status verification** (`cap.acme-claims.invoice-verification`, Supported): Queries Sample Billing Core to confirm settlement status and prevent duplicate billing claims.
