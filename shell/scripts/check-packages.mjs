#!/usr/bin/env node
/**
 * Verifies that @satish-krishna/dojo-shell-contract and @satish-krishna/dojo-module-harness build, pack,
 * keep version parity with DOJO_CONTRACT_VERSION, and can be consumed from packed tarballs by an external
 * TypeScript + Node ESM consumer without relying on shell/ tsconfig path aliases.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PACKAGES, buildPackages } from './build-packages.mjs';

const SHELL_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TSC = join(SHELL_ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';

buildPackages();

const contractPkg = JSON.parse(readFileSync(join(PACKAGES[0].dir, 'package.json'), 'utf8'));
const harnessPkg = JSON.parse(readFileSync(join(PACKAGES[1].dir, 'package.json'), 'utf8'));

// Verify compiled ESM runtime exports and DOJO_CONTRACT_VERSION parity with package.json.
const contractMod = await import(pathToFileURL(join(PACKAGES[0].dir, 'dist', 'manifest.js')).href);
assert.equal(
  contractMod.DOJO_CONTRACT_VERSION,
  contractPkg.version,
  `DOJO_CONTRACT_VERSION (${contractMod.DOJO_CONTRACT_VERSION}) must match shell-contract package.json version (${contractPkg.version})`,
);
assert.equal(contractMod.isContractCompatible(`^${contractPkg.version}`, contractMod.DOJO_CONTRACT_VERSION), true);

const harnessPeer = harnessPkg.peerDependencies?.[contractPkg.name];
assert.ok(harnessPeer, `module-harness must declare peerDependency on ${contractPkg.name}`);
assert.equal(
  contractMod.isContractCompatible(harnessPeer, contractPkg.version),
  true,
  `module-harness peerDependency (${harnessPeer}) is incompatible with shell-contract ${contractPkg.version}`,
);

// Pack both packages into tarballs and verify a clean external consumer compiles against them.
const workDir = mkdtempSync(join(tmpdir(), 'dojo-pkg-check-'));
try {
  const packDir = join(workDir, 'tarballs');
  const consumerDir = join(workDir, 'consumer');
  const scopeDir = join(consumerDir, 'node_modules', '@satish-krishna');
  mkdirSync(packDir, { recursive: true });
  mkdirSync(scopeDir, { recursive: true });

  for (const pkg of PACKAGES) {
    const tgzName = execFileSync(NPM, ['pack', '--pack-destination', packDir, '--silent'], {
      cwd: pkg.dir,
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .pop();

    const shortName = pkg.name.split('/')[1];
    const targetDir = join(scopeDir, shortName);
    mkdirSync(targetDir, { recursive: true });
    execFileSync('tar', ['-xzf', join(packDir, tgzName), '-C', targetDir, '--strip-components=1']);
  }

  // Share peer dependencies (@angular, zod, rxjs) from shell/node_modules as an external app would install them.
  for (const peer of ['@angular', 'zod', 'rxjs']) {
    symlinkSync(join(SHELL_ROOT, 'node_modules', peer), join(consumerDir, 'node_modules', peer), 'dir');
  }

  writeFileSync(
    join(consumerDir, 'package.json'),
    JSON.stringify({ name: 'external-module-consumer', private: true, type: 'module' }, null, 2),
  );
  writeFileSync(
    join(consumerDir, 'tsconfig.json'),
    JSON.stringify(
      {
        compilerOptions: {
          target: 'ES2022',
          module: 'NodeNext',
          moduleResolution: 'NodeNext',
          strict: true,
          noEmit: true,
          skipLibCheck: true,
        },
        include: ['consumer.ts'],
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(consumerDir, 'consumer.ts'),
    `import { inject } from '@angular/core';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_CONTRACT_VERSION,
  DOJO_EVENT_BUS,
  DOJO_EVENT_TOPICS,
  DOJO_GATED_SAVE,
  DOJO_MESSAGE_CATEGORIES,
  DOJO_NAV,
  DOJO_STATUS_MESSAGES,
  createDojoLogger,
  dojoModuleManifestSchema,
  isContractCompatible,
  type DojoModuleManifest,
} from '@satish-krishna/dojo-shell-contract';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';

export const manifest: DojoModuleManifest = dojoModuleManifestSchema.parse({
  schemaVersion: 1,
  id: 'external-smoke',
  version: '1.0.0',
  contractRange: \`^\${DOJO_CONTRACT_VERSION}\`,
});

export function smokeCheck(): boolean {
  void provideModuleHarness({ brand: 'support' });
  void [
    DOJO_AUTH,
    DOJO_BRAND,
    DOJO_EVENT_BUS,
    DOJO_EVENT_TOPICS.logRecord,
    DOJO_GATED_SAVE,
    DOJO_MESSAGE_CATEGORIES.waiting,
    DOJO_NAV,
    DOJO_STATUS_MESSAGES,
    createDojoLogger,
    MODULE_HARNESS,
    inject,
  ];
  return isContractCompatible(manifest.contractRange, DOJO_CONTRACT_VERSION);
}
`,
  );

  execFileSync(TSC, ['-p', join(consumerDir, 'tsconfig.json')], { stdio: 'inherit' });
  console.log(
    `package check passed: ${contractPkg.name}@${contractPkg.version} and ${harnessPkg.name}@${harnessPkg.version} packed and verified against an external TypeScript consumer`,
  );
} finally {
  rmSync(workDir, { recursive: true, force: true });
}
