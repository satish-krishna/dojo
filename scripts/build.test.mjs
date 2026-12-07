import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  hasMissingNpmDeps,
  prepareCommandEnv,
  psQuote,
  resolveGitHubPackagesToken,
  resolveSpawnSpec,
} from './exec-utils.mjs';

describe('resolveSpawnSpec', () => {
  it('never uses cmd.exe shell for node.exe with spaces in path on Windows', () => {
    const nodeExe = 'C:\\Program Files\\nodejs\\node.exe';
    const spec = resolveSpawnSpec(nodeExe, ['D:\\My Workspaces\\dojo\\desktop\\scripts\\prepare-sidecar.mjs', '--rid', 'win-x64'], {
      platform: 'win32',
      execPath: nodeExe,
    });
    assert.equal(spec.file, nodeExe);
    assert.equal(spec.shell, false);
    assert.deepEqual(spec.args, ['D:\\My Workspaces\\dojo\\desktop\\scripts\\prepare-sidecar.mjs', '--rid', 'win-x64']);
  });

  it('never uses cmd.exe shell for dotnet, cargo, or powershell on Windows', () => {
    for (const cmd of ['dotnet', 'cargo', 'powershell']) {
      const spec = resolveSpawnSpec(cmd, ['--version'], { platform: 'win32' });
      assert.equal(spec.file, cmd);
      assert.equal(spec.shell, false);
    }
  });

  it('invokes npm-cli.js directly via node.exe on Windows when npm_execpath is present', () => {
    const nodeExe = 'C:\\Program Files\\nodejs\\node.exe';
    const npmCli = 'C:\\Program Files\\nodejs\\node_modules\\npm\\bin\\npm-cli.js';
    const spec = resolveSpawnSpec('npm', ['run', 'build'], {
      platform: 'win32',
      execPath: nodeExe,
      env: { npm_execpath: npmCli },
      exists: (p) => p === npmCli,
    });
    assert.equal(spec.file, nodeExe);
    assert.equal(spec.shell, false);
    assert.deepEqual(spec.args, [npmCli, 'run', 'build']);
  });

  it('quotes spaced args when falling back to shell for npm on Windows without npm_execpath', () => {
    const spec = resolveSpawnSpec('npm', ['run', 'build', '--', '--out', 'D:\\My Output\\dir'], {
      platform: 'win32',
      env: {},
    });
    assert.equal(spec.file, 'npm');
    assert.equal(spec.shell, true);
    assert.deepEqual(spec.args, ['run', 'build', '--', '--out', '"D:\\My Output\\dir"']);
  });

  it('never uses shell on Linux or macOS', () => {
    for (const platform of ['linux', 'darwin']) {
      const spec = resolveSpawnSpec('npm', ['run', 'build'], { platform });
      assert.equal(spec.file, 'npm');
      assert.equal(spec.shell, false);
    }
  });
});

describe('psQuote', () => {
  it('wraps paths in single quotes and doubles embedded apostrophes', () => {
    assert.equal(psQuote("D:\\User's Files\\dojo-portable"), "'D:\\User''s Files\\dojo-portable'");
  });
});

describe('resolveGitHubPackagesToken', () => {
  it('prefers SHOKUNIN_NUGET_TOKEN and trims whitespace', () => {
    assert.equal(
      resolveGitHubPackagesToken({
        SHOKUNIN_NUGET_TOKEN: '  ghp_primary  ',
        SHOKUNIN_PACKAGES_TOKEN: 'ghp_secondary',
        NODE_AUTH_TOKEN: 'ghp_node',
      }),
      'ghp_primary',
    );
  });

  it('falls back through SHOKUNIN_PACKAGES_TOKEN, NUGET_TOKEN, NODE_AUTH_TOKEN, and GITHUB_PACKAGES_TOKEN', () => {
    assert.equal(resolveGitHubPackagesToken({ SHOKUNIN_PACKAGES_TOKEN: 'ghp_pkg' }), 'ghp_pkg');
    assert.equal(resolveGitHubPackagesToken({ NUGET_TOKEN: 'ghp_nuget' }), 'ghp_nuget');
    assert.equal(resolveGitHubPackagesToken({ NODE_AUTH_TOKEN: 'ghp_node' }), 'ghp_node');
    assert.equal(resolveGitHubPackagesToken({ GITHUB_PACKAGES_TOKEN: 'ghp_gh' }), 'ghp_gh');
    assert.equal(resolveGitHubPackagesToken({ SHOKUNIN_NUGET_TOKEN: '   ' }), '');
  });
});

describe('prepareCommandEnv', () => {
  it('writes a temporary userconfig for npm referencing DOJO_GITHUB_PACKAGES_TOKEN when SHOKUNIN_NUGET_TOKEN is set', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'dojo-build-test-'));
    try {
      const fakeHome = join(sandbox, 'home');
      mkdirSync(fakeHome, { recursive: true });
      writeFileSync(join(fakeHome, '.npmrc'), 'audit=false\n', 'utf8');

      const { env, cleanup } = prepareCommandEnv('npm', {
        env: { SHOKUNIN_NUGET_TOKEN: 'ghp_secret_value' },
        homeDir: fakeHome,
        tempRoot: sandbox,
      });

      assert.equal(env.SHOKUNIN_NUGET_TOKEN, 'ghp_secret_value');
      assert.equal(env.NODE_AUTH_TOKEN, 'ghp_secret_value');
      assert.equal(env.DOJO_GITHUB_PACKAGES_TOKEN, 'ghp_secret_value');
      assert.ok(env.NPM_CONFIG_USERCONFIG, 'expected temporary NPM_CONFIG_USERCONFIG');

      const rcContent = readFileSync(env.NPM_CONFIG_USERCONFIG, 'utf8');
      assert.match(rcContent, /^audit=false$/m);
      assert.match(rcContent, /^\/\/npm\.pkg\.github\.com\/:_authToken=\$\{DOJO_GITHUB_PACKAGES_TOKEN\}$/m);
      assert.ok(!rcContent.includes('ghp_secret_value'), 'raw token must never be written to disk');

      // Verify real npm sees the protected GitHub Packages auth token.
      const baseEnv = { ...process.env };
      delete baseEnv.NPM_CONFIG_USERCONFIG;
      delete baseEnv.npm_config_userconfig;
      const npmList = execFileSync('npm', ['config', 'list'], {
        env: { ...baseEnv, ...env },
        encoding: 'utf8',
      });
      assert.match(npmList, /\/\/npm\.pkg\.github\.com\/:_authToken = \(protected\)/);

      const tempPath = env.NPM_CONFIG_USERCONFIG;
      cleanup();
      assert.equal(existsSync(tempPath), false);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('keeps an existing NPM_CONFIG_USERCONFIG untouched when it already configures GitHub Packages auth', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'dojo-build-test-'));
    try {
      const existingRc = join(sandbox, 'ci.npmrc');
      writeFileSync(existingRc, '//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}\n', 'utf8');

      const { env, cleanup } = prepareCommandEnv('npm', {
        env: {
          NPM_CONFIG_USERCONFIG: existingRc,
          SHOKUNIN_NUGET_TOKEN: 'ghp_token',
        },
        homeDir: sandbox,
        tempRoot: sandbox,
      });

      assert.equal(env.NPM_CONFIG_USERCONFIG, existingRc);
      assert.equal(env.NODE_AUTH_TOKEN, 'ghp_token');
      cleanup();
      assert.equal(existsSync(existingRc), true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('propagates fallback tokens into SHOKUNIN_NUGET_TOKEN for dotnet without creating an npmrc', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'dojo-build-test-'));
    try {
      const { env, cleanup } = prepareCommandEnv('dotnet', {
        env: { SHOKUNIN_PACKAGES_TOKEN: 'ghp_ci_token' },
        homeDir: sandbox,
        tempRoot: sandbox,
      });

      assert.equal(env.SHOKUNIN_NUGET_TOKEN, 'ghp_ci_token');
      assert.equal(env.NPM_CONFIG_USERCONFIG, undefined);
      cleanup();
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('leaves env untouched when no GitHub Packages token is set', () => {
    const inputEnv = { PATH: process.env.PATH ?? '' };
    const { env, cleanup } = prepareCommandEnv('npm', { env: inputEnv });
    assert.equal(env, inputEnv);
    cleanup();
  });
});

describe('hasMissingNpmDeps', () => {
  it('returns true when a newly added dependency is absent even if the marker package exists', () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'dojo-deps-test-'));
    try {
      mkdirSync(join(sandbox, 'node_modules', '@angular', 'build'), { recursive: true });
      writeFileSync(
        join(sandbox, 'package.json'),
        JSON.stringify({
          dependencies: { '@satish-krishna/kata-runner': '^4.4.0' },
          devDependencies: { '@angular/build': '^22.1.7' },
        }),
        'utf8',
      );

      assert.equal(hasMissingNpmDeps(sandbox, '@angular/build'), true);

      mkdirSync(join(sandbox, 'node_modules', '@satish-krishna', 'kata-runner'), { recursive: true });
      assert.equal(hasMissingNpmDeps(sandbox, '@angular/build'), false);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
