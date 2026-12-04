import { defineConfig } from 'vitest/config';

// check:brand. Runs in Node, not jsdom: it reads the bundles under deployments/ from disk.
export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts'],
    environment: 'node',
  },
});
