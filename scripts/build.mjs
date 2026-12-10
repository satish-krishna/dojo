#!/usr/bin/env node
/**
 * Cross-platform root orchestrator for Dojo. Automatically installs missing npm dependencies
 * in `shell/` and `desktop/` so a single command from the repository root works on a fresh clone.
 *
 * Commands:
 *   setup      Install npm dependencies for shell/ and desktop/ and restore host/ .NET packages
 *   shell      Ensure shell/ dependencies and build the Angular production bundle
 *   host       Build the .NET 10 Dojo.Host in Release configuration
 *   knowledge  Validate and build dojo-knowledge-workspace.zip + dojo-latest.json + .sha256
 *   build      Run shell + host + knowledge builds
 *   portable   Ensure all dependencies and build a zero-install portable desktop package (forwards extra flags)
 *   desktop    Ensure all dependencies and build native OS desktop installers
 *   test       Run unit tests across shell/, host/, knowledge/, desktop/ (Rust), and .github/ conventions
 *   e2e        Run full-stack Playwright E2E tests in e2e/ (pass --skip-build to reuse existing shell/host builds)
 *   capture:docs Refresh documentation UI screenshots using the DojoApp Page Objects in e2e/
 */
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureNpmDeps, runCommand as run } from './exec-utils.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const SHELL_DIR = join(REPO_ROOT, 'shell');
const HOST_DIR = join(REPO_ROOT, 'host');
const DESKTOP_DIR = join(REPO_ROOT, 'desktop');
const E2E_DIR = join(REPO_ROOT, 'e2e');

const [command = 'build', ...extraArgs] = process.argv.slice(2);

function ensureE2eBuild(args) {
  const skipBuild = args.includes('--skip-build');
  const forwarded = args.filter((arg) => arg !== '--skip-build');
  const shellIndex = join(SHELL_DIR, 'dist', 'shell', 'browser', 'index.html');
  const hostDll = join(HOST_DIR, 'Dojo.Host', 'bin', 'Release', 'net10.0', 'Dojo.Host.dll');

  if (!skipBuild || !existsSync(shellIndex)) {
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run('npm', ['run', 'build'], SHELL_DIR);
  }
  if (!skipBuild || !existsSync(hostDll)) {
    run('dotnet', ['build', 'Dojo.Host.slnx', '--configuration', 'Release'], HOST_DIR);
  }
  ensureNpmDeps(E2E_DIR, '@playwright/test');
  return forwarded;
}

switch (command) {
  case 'setup':
    ensureNpmDeps(SHELL_DIR, '@angular/build', true);
    ensureNpmDeps(DESKTOP_DIR, '@tauri-apps/cli', true);
    ensureNpmDeps(E2E_DIR, '@playwright/test', true);
    console.log('Restoring .NET 10 host packages...');
    run('dotnet', ['restore', 'Dojo.Host.slnx'], HOST_DIR);
    break;

  case 'shell':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run('npm', ['run', 'build', ...extraArgs], SHELL_DIR);
    break;

  case 'host':
    run('dotnet', ['build', 'Dojo.Host.slnx', '--configuration', 'Release', ...extraArgs], HOST_DIR);
    break;

  case 'knowledge':
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-dojo-kit.mjs'), ...extraArgs], REPO_ROOT);
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-producer-plugin.mjs'), ...extraArgs], REPO_ROOT);
    break;

  case 'kb-plugin':
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-producer-plugin.mjs'), ...extraArgs], REPO_ROOT);
    break;

  case 'build':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run('npm', ['run', 'build'], SHELL_DIR);
    run('dotnet', ['build', 'Dojo.Host.slnx', '--configuration', 'Release'], HOST_DIR);
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-dojo-kit.mjs')], REPO_ROOT);
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-producer-plugin.mjs')], REPO_ROOT);
    break;

  case 'portable':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    ensureNpmDeps(DESKTOP_DIR, '@tauri-apps/cli');
    run(process.execPath, [join(DESKTOP_DIR, 'scripts', 'package-portable.mjs'), ...extraArgs], DESKTOP_DIR);
    break;

  case 'desktop':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    ensureNpmDeps(DESKTOP_DIR, '@tauri-apps/cli');
    run('npm', ['run', 'build', ...extraArgs], DESKTOP_DIR);
    break;

  case 'smoke:desktop':
    run(process.execPath, [join(DESKTOP_DIR, 'scripts', 'smoke-desktop.mjs'), ...extraArgs], DESKTOP_DIR);
    break;

  case 'e2e': {
    const forwarded = ensureE2eBuild(extraArgs);
    run('npm', ['run', 'typecheck'], E2E_DIR);
    run('npm', ['test', ...(forwarded.length ? ['--', ...forwarded] : [])], E2E_DIR);
    break;
  }

  case 'capture:docs': {
    const forwarded = ensureE2eBuild(extraArgs);
    run('npm', ['run', 'capture:docs', ...(forwarded.length ? ['--', ...forwarded] : [])], E2E_DIR);
    break;
  }

  case 'test':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run(process.execPath, ['--test', join(REPO_ROOT, 'scripts', 'build.test.mjs')], REPO_ROOT);
    run('npm', ['test', '--', '--watch=false'], SHELL_DIR);
    run('dotnet', ['test', 'Dojo.Host.slnx', '--configuration', 'Release'], HOST_DIR);
    run(process.execPath, ['--test', join(REPO_ROOT, 'knowledge', 'mcp', 'kit-engine.test.mjs'), join(REPO_ROOT, 'knowledge', 'mcp', 'context-folder.test.mjs')], REPO_ROOT);
    run(process.execPath, ['--test', join(REPO_ROOT, 'knowledge', 'scripts', 'build-producer-plugin.test.mjs')], REPO_ROOT);
    run('cargo', ['test', '--manifest-path', join(DESKTOP_DIR, 'src-tauri', 'Cargo.toml')], REPO_ROOT);
    run(process.execPath, ['--test', join(REPO_ROOT, '.github', 'scripts', 'check-conventions.test.mjs')], REPO_ROOT);
    break;

  default:
    console.error(`Unknown command '${command}'. Supported: setup, shell, host, knowledge, kb-plugin, build, portable, desktop, smoke:desktop, e2e, capture:docs, test.`);
    process.exit(2);
}
