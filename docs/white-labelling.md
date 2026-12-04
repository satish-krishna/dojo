# White-labelling

White-labelling is a first-class requirement, not a theme feature added later. Dojo must deploy under a different name, colors, fonts, logo, icons and wording through configuration alone. A rebrand is a configuration change reviewed like any other; it is never a code change, a fork or a rebuild.

## The requirement

1. **Nothing brand-specific in code.** No product name, color value, font, logo, seal or icon choice is written into a component, a template, a stylesheet, an email, an API response or a log message. Code reads them from brand tokens.
2. **One brand configuration per deployment.** A deployment is given a brand bundle (tokens plus assets) at start-up. The same build artifact serves every brand.
3. **The default brand is just a brand.** "Dojo", the sumi-ink palette, IBM Plex, the Hanada-azure accent and the kanji seals ship as the default bundle, and are replaced the same way any other brand is.
4. **Both themes, always.** A brand supplies light and dark values for every color token. Text pairs must clear WCAG AA (4.5:1) and the focus ring 3:1 in both themes; the build checks the arithmetic, so a brand that fails does not ship.
5. **Wording is brand too.** The product name, module names, the name of a gate or a run where a deployment wants its own terms, and the sender name on notifications all come from the brand bundle.
6. **Brand is not tenant data and not domain data.** A brand says how Dojo looks and what it is called. Which agents, workflows and domain knowledge a deployment has is data held elsewhere (see the README).

## Flavors

Two flavors exist today, and they are the same system:

- **Engineering Dojo** builds systems: software change workflows, code review, the agent catalog.
- **Domain Dojos**, for example a customer support Dojo, hold the business agents and workflows for one team, and may switch on domain modules of their own.

A flavor differs from another only by **data** (which modules are switched on, which agents and workflows are in its catalog, which domain knowledge it reads) and by **brand** (name, colors, icons; a domain deployment might use plain named icons rather than kanji seals). There is no flavor-specific code path.

## Shape of a brand bundle

The schema is `shell/src/app/brand/brand.schema.ts` (`schemaVersion` 1), and `shell/README.md` describes a deployment folder. The example below is illustrative; the schema in the shell is the contract.

```json
{
  "brand": "dojo",
  "product": { "name": "Dojo", "shortName": "Dojo", "tagline": "Agents do the work. Named people make the decisions." },
  "assets": { "logo": "logo.svg", "logoMark": "mark.svg", "favicon": "favicon.svg" },
  "typography": { "sans": "IBM Plex Sans", "mono": "IBM Plex Mono", "display": "IBM Plex Sans" },
  "themes": {
    "dark":  { "background": "…", "foreground": "…", "accent": "…", "muted": "…", "border": "…", "status-ok": "…", "status-wait": "…", "status-fail": "…" },
    "light": { "background": "…", "foreground": "…", "accent": "…", "muted": "…", "border": "…", "status-ok": "…", "status-wait": "…", "status-fail": "…" }
  },
  "defaultTheme": "dark",
  "modules": {
    "catalog":  { "label": "Agent catalog", "icon": "seal:録" },
    "runs":     { "label": "Runs",          "icon": "seal:型" },
    "gate":     { "label": "Gate",          "icon": "seal:関" }
  },
  "terms": { "gate": "Gate", "run": "Run", "approver": "Approver" }
}
```

An icon is either a seal (a character drawn in the seal style) or a named icon from the shell's icon set, so a brand chooses between them without code.

## How it reaches each part

```mermaid
flowchart LR
    B[Brand bundle<br/>tokens and assets] --> H[.NET Dojo host<br/>loads and validates at start-up]
    H -- serves tokens as CSS custom properties and JSON --> S[Angular shell]
    S -- theme and brand tokens in the shell contract --> M[Every module]
    H -- product name and sender --> N[Notifications and emails]
```

- **Frontend.** Every color, radius and font in the shell and in each module is a CSS custom property set from the bundle. Components style only against tokens, never a literal value; the lint and stylelint gates reject a literal.
- **Host.** The .NET host validates the bundle at start-up (every token present for both themes, contrast passes, assets exist) and refuses to start on an invalid one, rather than shipping a half-branded page.
- **Modules.** A module gets the brand through the shell contract, the same way it gets the auth token. A module never ships its own palette.

## Acceptance

A rebrand is done when a deployment started with a second bundle shows the new name, colors, fonts, logo and icons on every screen and in every outbound message, in both themes, with no change to the code or the build.
