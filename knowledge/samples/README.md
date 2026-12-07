# Fictional Knowledge Base Sample Fixtures

Every file in this folder is a **fictional sample fixture** used to test and demonstrate the multi-system Knowledge Base module, cross-system landscape auto-synthesis, freshness/update detection, screenshots, and KB articles.

No real organization, product, customer, or domain data is stored here. Real deployments supply their own systems and articles via runtime storage (`Host:Knowledge:StoragePath`) and Gate-approved submissions.

## Included fixtures

- `systems/acme-billing/1.0.0` and `systems/acme-billing/1.1.0`: Fictional billing system with two approved versions so update detection (`v1.0.0 -> v1.1.0`) and plain-English capability diffs work out of the box.
- `systems/acme-claims/1.0.0`: Fictional claims portal referencing `acme-billing` via `Customer ID` and `Invoice ID` so cross-system auto-synthesis builds a real Mermaid landscape and shared glossary.
- `intent/acme/context/acme-cart/`: Fictional repository context folder, laid out as the hoshin context skill writes it (`overview.md` linking down to `rules.md`, `capabilities.md`, `data-and-concepts.md`, `integrations.md`, `constraints-and-gaps.md`, `workflows.md` and `screenshots/`), which the Knowledge Base reads as it is.
- `articles/intent-writing-guide.json`: Fictional KB article showing how articles live alongside system context kits.
