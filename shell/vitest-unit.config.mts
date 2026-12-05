import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const monacoStub = fileURLToPath(new URL('./scripts/vitest-monaco-stub.mjs', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Monaco requires real browser workers and layout; stub it in jsdom unit tests while Playwright tests real Monaco.
      'monaco-editor': monacoStub,
    },
  },
  test: {
    server: {
      deps: {
        // @satish-krishna/shokunin-client emits extensionless relative ESM imports (TypeScript moduleResolution: Bundler).
        inline: [/@satish-krishna\/shokunin-/],
      },
    },
  },
});
