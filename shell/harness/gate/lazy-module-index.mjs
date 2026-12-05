import noEagerModuleImport from './rules/no-eager-module-import.ts';

// The `lazy` eslint plugin: every module under src/app/modules/<id>/ is a lazy
// chunk of its own. The shell reaches a built-in module only through a dynamic
// import() in BUILT_IN_MODULES and an external one only through the remote
// loader, so a static import of module code from anywhere else is an error.
// scripts/check-bundles.mjs checks the same property from the other side, on
// the built output. messageId -> kind:
//   eagerModuleImport -> eager-module-import
const plugin = {
  meta: { name: 'lazy', version: '1.0.0' },
  rules: {
    'no-eager-module-import': noEagerModuleImport,
  },
};

export default plugin;
