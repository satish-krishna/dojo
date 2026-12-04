#!/usr/bin/env node
/**
 * Compiles the publishable Dojo contract packages into `dist/` (ESM + `.d.ts` declarations)
 * in dependency order: shell-contract first, then module-harness.
 */
import { execFileSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHELL_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSC = join(SHELL_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');

export const PACKAGES = [
  { dir: join(SHELL_ROOT, 'libs', 'shell-contract'), name: '@satish-krishna/dojo-shell-contract' },
  { dir: join(SHELL_ROOT, 'libs', 'module-harness'), name: '@satish-krishna/dojo-module-harness' },
];

export function buildPackages() {
  for (const pkg of PACKAGES) {
    rmSync(join(pkg.dir, 'dist'), { recursive: true, force: true });
    execFileSync(TSC, ['-p', join(pkg.dir, 'tsconfig.build.json')], {
      cwd: SHELL_ROOT,
      stdio: 'inherit',
    });
  }
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll('\\', '/'))) {
  buildPackages();
  console.log(`Built ${PACKAGES.length} publishable package(s).`);
}
