# `@satish-krishna/dojo-shell-contract`

The five-primitive Angular DI contract (`DOJO_AUTH`, `DOJO_NAV`, `DOJO_BRAND`, `DOJO_EVENT_BUS`, `DOJO_GATED_SAVE`), `DojoModuleManifest` schema, and semver compatibility checker for external modules hosted inside the Dojo shell.

## Installing from GitHub Packages

Add the GitHub Packages registry mapping to your module repository's `.npmrc`:

```ini
@satish-krishna:registry=https://npm.pkg.github.com
```

Then install the contract (and optional local test harness):

```bash
npm install @satish-krishna/dojo-shell-contract
npm install -D @satish-krishna/dojo-module-harness
```

Configure `@satish-krishna/dojo-shell-contract` as a strict singleton in your Native Federation config so the shell and your remote share one `InjectionToken` identity at runtime. See [docs/external-modules.md](https://github.com/satish-krishna/dojo/blob/main/docs/external-modules.md).
