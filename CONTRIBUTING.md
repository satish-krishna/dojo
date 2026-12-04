# Contributing to Dojo

Thank you for contributing to Dojo. Read [README.md](README.md), [AGENTS.md](AGENTS.md), and the document under `docs/` for the area you are changing before opening a pull request. If you are working inside the Angular shell, also read [shell/README.md](shell/README.md) and [shell/AGENTS.md](shell/AGENTS.md); for the `.NET` host, read [host/README.md](host/README.md).

## Core rules

- **No domain data in this repository.** Context, policies, real catalog entries, business workflow definitions, and audit records live in the repositories of the teams that own them. Samples and fixtures must be clearly marked as such (for example `shell/deployments/support-example/`).
- **White-labelling is mandatory.** Never hardcode a product name, color, font, logo, seal, or icon choice in code, templates, stylesheets, API responses, or outbound messages. Read them from brand tokens (`docs/white-labelling.md`, `shell/src/app/brand/brand.schema.ts`). Any new brand token or icon must update the schema, every bundle under `shell/deployments/`, and `host/Dojo.Host/Brand/BrandBundleValidator.cs`, and pass `npm run check:brand`.
- **No flavor-specific code paths.** Engineering and domain Dojos differ only by data (`modules.json`, catalog, domain knowledge) and brand (`brand.json`).
- **Documentation style and progressive disclosure.** Every new module or major shell capability must add its own specification under `docs/<module>.md` with captured screenshots under `docs/assets/`, linked from `README.md` (concise overview in `README.md`, deeper design and walkthroughs in `docs/<module>.md`). Markdown files have no hard wraps (one line per paragraph). Diagrams use Mermaid, never ASCII art.
- **Branch and pull request workflow.** Never push directly to `main`. Every change goes on a branch and through a pull request.

## Branch naming

Branch names are enforced automatically in CI (`.github/workflows/pr-conventions.yml`). Use the format `<type>/<short-kebab-description>`, optionally starting the description with an issue number (`<type>/<issue-id>-<short-kebab-description>`):

- **Allowed types**: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- **Description**: lowercase ASCII letters, digits, and single hyphens only (`[a-z0-9]+(?:-[a-z0-9]+)*`).

Examples of valid branch names:

- `feat/in-app-event-bus`
- `fix/42-brand-contrast-fallback`
- `docs/external-module-spec`
- `ci/conventional-commits`
- `chore/update-spartan-primitives`

Automated dependency branches (`dependabot/*`, `renovate/*`) are exempt.

## Commit messages and pull request titles

Both **every commit in a pull request** and the **pull request title** must follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/), enforced automatically in CI:

```text
<type>(<optional-scope>): <description>
```

- **Allowed types**: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.
- **Optional scope**: lowercase kebab-case noun naming the area touched, such as `shell`, `shell-contract`, `brand`, `contracts`, `host`, `gate`, `catalog`, `runner`, `docs`, `ci`, or `deps`.
- **Breaking changes**: append `!` before the colon (for example `feat(contracts)!: require schemaVersion 2 for modules.json`) and explain the change in a `BREAKING CHANGE:` footer in the commit body.
- **Description**: non-empty, imperative mood, no trailing period, and keep the header line at or under 100 characters (72 characters recommended).
- **Merge and revert commits**: standard Git merge commits (`Merge ...`) and Git revert commits (`Revert "..."`) are permitted on feature branches.

Examples of valid commit messages and PR titles:

- `feat(shell): add in-app event bus and notifications flyout`
- `fix(brand): reject missing module entries in check:brand`
- `docs: add contributing guidelines and external module spec`
- `ci: enforce conventional commits and branch naming on pull requests`
- `refactor(contracts)!: open module IDs to validated slugs`

## Running checks locally

Run the full verification suite before opening or updating a pull request.

### Angular shell (`shell/`)

```bash
cd shell
npm ci
npm run lint
npm test -- --watch=false
npm run check:brand
npm run check:responsive
npm run check:contrast
npm run check:wiring
npm run typecheck:harness
npm run test:harness
npm run test:schematics
npm run build
npm run check:boot
npm run check:interaction
```

### .NET Dojo host (`host/`)

```bash
cd host
dotnet test Dojo.Host.slnx
```

### Repository convention check

```bash
node --test .github/scripts/check-conventions.test.mjs
```

## Pull request checklist

- Branch name matches `<type>/<kebab-case-description>`.
- Pull request title and every commit follow Conventional Commits 1.0.0.
- All CI checks pass (`ci / shell`, `ci / host`, `ci / shell-pr-gates`, and `pr-conventions / conventions`).
- Any brand token or icon change updates every bundle under `shell/deployments/`, `host/Dojo.Host/Brand/BrandBundleValidator.cs`, and passes `npm run check:brand`.
- Documentation paragraphs are single lines (no hard wraps) and diagrams are Mermaid.
- No domain data or secrets are included.
