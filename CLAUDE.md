# Dojo

This repository builds the Dojo system: a gated agent network. Read `README.md`, then the document under `docs/` for the area you are changing.

## Layout

- `shell/` is the Angular shell, built from the angular-jig template. Its own `CLAUDE.md` and `README.md` govern work inside it, and its commands run from that folder.

## Rules

- No domain data in this repository: no context, domain knowledge, real catalog entries, business workflow definitions or audit records. Samples and fixtures must be clearly marked as such.
- White-labelling is a requirement: never write a product name, color, font, logo, seal or icon choice into code. Read it from brand tokens (`docs/white-labelling.md`).
- No flavor-specific code paths. Engineering and domain flavors differ by data and brand only.
- Stack: .NET backend, Angular frontend.
- Markdown has no hard wraps: one line per paragraph. Diagrams are Mermaid, never ASCII art.
- Every change goes on a branch and through a pull request; never push to `main` once it exists.
