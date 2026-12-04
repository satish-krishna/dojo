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
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..');
const SHELL_DIR = join(REPO_ROOT, 'shell');
const HOST_DIR = join(REPO_ROOT, 'host');
const DESKTOP_DIR = join(REPO_ROOT, 'desktop');

const WIN_SHELL_CMDS = new Set(['npm', 'npx']);

function run(cmd, args, cwd) {
  if (process.platform === 'win32' && WIN_SHELL_CMDS.has(cmd)) {
    const npmExecPath = process.env.npm_execpath;
    if (cmd === 'npm' && npmExecPath && /\.[cm]?js$/i.test(npmExecPath) && existsSync(npmExecPath)) {
      execFileSync(process.execPath, [npmExecPath, ...args], { cwd, stdio: 'inherit' });
      return;
    }
    const quotedArgs = args.map((arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg));
    execFileSync(cmd, quotedArgs, { cwd, stdio: 'inherit', shell: true });
    return;
  }
  execFileSync(cmd, args, { cwd, stdio: 'inherit' });
}

function ensureNpmDeps(dir, markerPackage, force = false) {
  const markerPath = join(dir, 'node_modules', ...markerPackage.split('/'));
  if (!force && existsSync(markerPath)) {
    return;
  }
  const hasLock = existsSync(join(dir, 'package-lock.json'));
  const installCmd = hasLock ? 'ci' : 'install';
  console.log(`Installing npm dependencies in ${dir} (npm ${installCmd})...`);
  run('npm', [installCmd], dir);
}

const [command = 'build', ...extraArgs] = process.argv.slice(2);

switch (command) {
  case 'setup':
    ensureNpmDeps(SHELL_DIR, '@angular/build', true);
    ensureNpmDeps(DESKTOP_DIR, '@tauri-apps/cli', true);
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
    break;

  case 'build':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run('npm', ['run', 'build'], SHELL_DIR);
    run('dotnet', ['build', 'Dojo.Host.slnx', '--configuration', 'Release'], HOST_DIR);
    run(process.execPath, [join(REPO_ROOT, 'knowledge', 'scripts', 'build-dojo-kit.mjs')], REPO_ROOT);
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

  case 'test':
    ensureNpmDeps(SHELL_DIR, '@angular/build');
    run('npm', ['test', '--', '--watch=false'], SHELL_DIR);
    run('dotnet', ['test', 'Dojo.Host.slnx', '--configuration', 'Release'], HOST_DIR);
    run(process.execPath, ['--test', join(REPO_ROOT, 'knowledge', 'mcp', 'kit-engine.test.mjs')], REPO_ROOT);
    run('cargo', ['test', '--manifest-path', join(DESKTOP_DIR, 'src-tauri', 'Cargo.toml')], REPO_ROOT);
    run(process.execPath, ['--test', join(REPO_ROOT, '.github', 'scripts', 'check-conventions.test.mjs')], REPO_ROOT);
    break;

  default:
    console.error(`Unknown command '${command}'. Supported: setup, shell, host, knowledge, build, portable, desktop, test.`);
    process.exit(2);
}
