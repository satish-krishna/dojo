# `@satish-krishna/dojo-module-harness`

Local mock shell harness (`provideModuleHarness`, `MODULE_HARNESS`, `HARNESS_BRAND_PRESETS`) for developing and dual-brand testing external Dojo modules without running Keycloak, the `.NET` host, or the Gate API.

## Installing from GitHub Packages

Add the GitHub Packages registry mapping to `.npmrc`:

```ini
@satish-krishna:registry=https://npm.pkg.github.com
```

Then install as a dev dependency alongside `@satish-krishna/dojo-shell-contract`:

```bash
npm install -D @satish-krishna/dojo-module-harness
```
