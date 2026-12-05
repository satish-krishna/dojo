You are an expert in TypeScript, Angular, and scalable web application development. You write functional, maintainable, performant, and accessible code following Angular and TypeScript best practices.

This is the Dojo shell, built from the angular-jig template. Read `README.md` and the root `AGENTS.md` first. Run every command from `shell/`; the shell has its own `package.json`.

## Dojo rules for the shell

- No brand in code. A product name, color, font, logo, seal, icon choice or a deployment's own word for something comes from the brand bundle (`deployments/<name>/brand.json`, schema in `src/app/brand/brand.schema.ts`), never from a template, stylesheet or TypeScript literal. `src/styles.css` holds only an unbranded grayscale fallback.
- Which modules a deployment shows (and which external federated remotes back them in `schemaVersion: 2`) is data (`modules.json`), never a code path. Module IDs are open kebab-case slugs, and every enabled module must have a matching entry in `brand.json`. There is no flavor-specific code.
- Modules always load lazily; this is strict. A built-in module lives in `src/app/modules/<id>/` and the shell reaches it only through its dynamic `import()` entry in `src/app/module-page/built-in-modules.ts`. Outside a module's folder, use `import type` for its types and nothing else; code two modules share goes in `src/app/shared/`. `npm run lint` fails a static import (`lazy/no-eager-module-import`, doc in `harness/rules/no-eager-module-import.md`) and `npm run check:bundles` fails module code in the initial bundle or one chunk mixing two modules.
- Keep the shell contract small (`libs/shell-contract/`, mapped as `@satish-krishna/dojo-shell-contract`). External modules receive `DOJO_AUTH`, `DOJO_NAV`, `DOJO_BRAND`, `DOJO_EVENT_BUS`, `DOJO_GATED_SAVE`, and `DOJO_STATUS_MESSAGES`. Use `@satish-krishna/dojo-module-harness` (`libs/module-harness/`) for isolated dual-brand module tests.
- Every backend call goes through jig's contract layer: add the operation to `src/app/contracts/operations.ts`, its HTTP route and Tauri command to `src/app/contracts/registry.ts`, and call it through a facade in `src/app/operations/`. Nothing above the transport port knows which wire is live, and nothing catches a raw wire error above `NormalizingTransport`.
- A new brand token or icon goes into the schema, both bundles under `deployments/`, `host/Dojo.Host/Brand/BrandBundleValidator.cs`, and `npm run check:brand` must pass.
- Every new shell module or shared capability must include a dedicated progressive-disclosure doc under `../docs/<module>.md` with captured UI screenshots under `../docs/assets/` linked from the root `../README.md`. Load the relevant `../docs/<module>.md` doc as context whenever changing or extending a module.

## TypeScript Best Practices

- Use strict type checking
- Prefer type inference when the type is obvious
- Avoid the `any` type; use `unknown` when type is uncertain

## Angular Best Practices

- Always use standalone components over NgModules
- Must NOT set `standalone: true` inside Angular decorators. It's the default in Angular v20+.
- Do NOT set `changeDetection: ChangeDetectionStrategy.OnPush` explicitly. `OnPush` is the default in Angular v22+.
- Use signals for state management
- Implement lazy loading for feature routes
- Do NOT use the `@HostBinding` and `@HostListener` decorators. Put host bindings inside the `host` object of the `@Component` or `@Directive` decorator instead
- Use `NgOptimizedImage` for all static images.
  - `NgOptimizedImage` does not work for inline base64 images.

## Accessibility Requirements

- It MUST pass all AXE checks.
- It MUST follow all WCAG AA minimums, including focus management, color contrast, and ARIA attributes.
- Every icon-only control needs an accessible name, and it should identify the record rather than repeat a generic verb: `[attr.aria-label]="'Edit ' + hero.name"`. Check first whether the primitive already supplies one — several render an `sr-only` span, and an explicit `aria-label` silently overrides it rather than adding to it.
- Heading level is a document-outline decision, not a component decision. `hlmCardTitle` is an attribute directive that attaches to any element, and the `<h3>` in spartan's examples is a placeholder. Pick the level the page needs; never skip one.
- Colour tokens are checked mechanically by `npm run check:contrast` and `npm run check:brand`. Text pairs must clear 4.5:1 and the focus ring 3:1, in both themes. A design document is not exempt: the palette that shipped at 2.80:1 came from a spec nobody had run the arithmetic on.

### Components

- Keep components small and focused on a single responsibility
- Use `input()` and `output()` functions instead of decorators
- Use `model()` for two-way bound properties with `[(prop)]` syntax instead of pairing `input()` with `output()`
- Use `computed()` for derived state
- Use `linkedSignal()` for state derived from multiple reactive sources that must stay synchronized
- Prefer inline templates for small components
- Prefer Signal Forms (`@angular/forms/signals`) for new forms. They are stable in Angular v22+ and provide signal-based state, type-safe field access, and schema-based validation
- When not using Signal Forms, prefer Reactive forms instead of Template-driven ones
- Do NOT use `ngClass`, use `class` bindings instead
- Do NOT use `ngStyle`, use `style` bindings instead
- When using external templates/styles, use paths relative to the component TS file.

## State Management

- Use signals for local component state
- Use `computed()` for derived state
- Keep state transformations pure and predictable
- Do NOT use `mutate` on signals, use `update` or `set` instead

## Component shape (MVVM)

Every routed screen is a thin component over a component-scoped ViewModel. This is enforced by five rules, so getting it wrong fails the build rather than the review.

- A ViewModel's class name ends in `ViewModel`. It is `@Injectable()` with **no** `providedIn`, and the component that uses it lists it in its own `providers: [XViewModel]`. A `providedIn: 'root'` ViewModel is a store wearing a different name; an injected-but-unprovided one is a `NullInjectorError` at runtime.
- A feature component holds no state. No property initialized with `signal()`, `computed()`, `linkedSignal()` or `form()`. All of it lives in the ViewModel and the template reads it off `vm`. Components under `src/app/ui/` are exempt, because a presentational form legitimately owns its own model.
- A feature component does not inject a data service — its ViewModel does. A `src/app/ui/` component injects nothing at all: inputs and outputs only. Note that any class whose name ends in `Service` counts, including `PreferencesService`.
- Never `.subscribe()` in a component or a ViewModel. Convert at the edge with `toSignal`, and prefer it to `route.snapshot`: the router reuses a component when only the id changes, so a snapshot read in `ngOnInit` shows the first record forever.
- Forms are Signal Forms over a zod schema, which is the single source of truth for shape, rules and field labels. Never restate a validator the schema already expresses, and never reach for `FormsModule`, `ReactiveFormsModule`, `ngModel` or `(ngSubmit)` — submission goes through `submission.action`.

**A method nobody calls is a bug, not dead weight.** `npm run check:wiring` fails on any public ViewModel or component member that no template references. Both of this project's worst shipped defects were exactly that: one left an Edit dialog opening onto an empty body, the other let a dismissed dialog make the next Create overwrite an unrelated record. Every counter read zero through both, because absent code is perfectly conformant.

## Verifying your work

Run these before claiming anything is done. A green board from an earlier state proves nothing about the tree in front of you.

```bash
npm run lint              # every house rule the hooks enforce (eslint plugins, the app-css gate, stylelint)
npm test -- --watch=false # unit tests
npm run check:brand       # brand + module schemas, assets, cross-file coverage, WCAG AA in both themes
npm run check:contrast    # WCAG AA over the design tokens
npm run check:wiring      # no orphaned members
npm run typecheck:harness # harness typecheck
npm run test:harness      # house rule & digest tests
npm run test:schematics   # slice generator tests
npm run build             # production build (enforces angular.json bundle budgets)
npm run check:bundles     # lazy chunk budgets + zero eager route/@angular/forms/@opentelemetry leakage
npm run check:boot        # every route renders without a runtime error
npm run check:interaction # every overlay opens, closes, logs nothing
npm run check:responsive  # 375 / 768 / 1280
```

Know what each one cannot see. `check:boot` renders and never clicks deeply into stateful forms, so it cannot exercise every flow. jsdom cannot drive a CDK overlay at all, so no unit test in this repo opens one. A drift counter measures the conformance of code that exists and is blind to code that was never written. Make tests cross the seam, and prove them by watching them fail before you trust them.

## When a gate blocks you

There are exactly two correct responses, and the guard's own message says so.

1. Satisfy the rule properly. Appearance on a primitive comes from its `variant`/`size` input or from editing the vendored copy under `libs/ui/` — that path is open and the gate ignores `libs/**`.
2. If you believe the rule itself is wrong, say so in your final response and stop.

What is never acceptable is making the check unable to see the problem — relocating content onto a non-primitive element, adding a second directive to quiet a counter, repurposing an unrelated variant, or expressing a forbidden class through a `[class.x]` binding the classifier does not read. All of those pass. None of them comply.

## House frontend conventions

### Before you write spartan markup, ask the docs

The `spartan-ui` MCP server is configured and running. Use it. Reading a Helm file under `libs/ui/` tells you a component's SELECTOR and nothing about how it must be composed, and composition is where these primitives actually break.

- Before writing any `hlm-*` markup you have not written before, call the spartan MCP (`spartan_components_get`, `spartan_docs_get`) or read the matching `rules/*.md` in the `spartan` skill.
- Grepping `libs/ui/` is not a substitute. `hlm-dialog-content` must sit on an `*hlmDialogPortal` template, `hlm-select-content` on `*hlmSelectPortal`, and `hlm-sheet-content` on `*hlmSheetPortal`.
- A dialog needs a way to close. Form components under `src/app/ui/` are presentational and know nothing about dialogs, so the host template drives it — a template reference on `<hlm-dialog>` whose `close()` the save and cancel handlers call.
- Icons use standalone `NgIcon` plus `provideIcons`, never `NgIconsModule`.
- Follow the `house-style` skill (`.claude/skills/house-style`) for layout and stylesheets, on top of the SpartanNG (`spartan` skill) docs. Every component is a `.ts`/`.html`/`.css` triad; template classes are BEM names only, and Tailwind lives in the component stylesheet through `@apply`, layout utilities only (padding on block root only); grid for regions, flex for inline runs, never nest flex to fake a grid.
- An entity's domain (model, zod schema, service, example data), its form and its manage screen are generated, not hand-written. Follow the `slice-generator` skill (`.claude/skills/slice-generator`): write `specs/<entity>.json`, check it with `npm run validate:spec -- specs/<entity>.json`, then `ng generate slice --spec specs/<entity>.json`.

## Templates

- Keep templates simple and avoid complex logic
- Use native control flow (`@if`, `@for`, `@switch`) instead of `*ngIf`, `*ngFor`, `*ngSwitch`
- Use the async pipe to handle observables
- Do not assume globals like (`new Date()`) are available.

## Services

- Design services around a single responsibility
- Use the `providedIn: 'root'` option for singleton services
- Prefer the `@Service` decorator over `@Injectable({providedIn: 'root'})` for new singleton services (Angular v22+)
- Use the `inject()` function instead of constructor injection

## House rules

The enforced house rules, loaded here so you have them before you write rather than only when the gate rejects you. The gate quotes the same text back on a violation, because both come from `harness/rules/*.md`; this is the generated digest of every rule's guidance section.

@harness/rules/HOUSE-RULES.md
