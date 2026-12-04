#!/usr/bin/env node
/**
 * Builds and packages a zero-install portable desktop distribution containing:
 *   - dojo-desktop[.exe]   (Tauri v2 binary with embedded Angular production build)
 *   - dojo-host[.exe]      (self-contained single-file .NET 10 sidecar)
 *   - resources/           (active white-labelled brand bundle + Knowledge Base templates/skills)
 *   - data/                (portable settings + default local Claude workspaces folder)
 *   - portable.marker      (activates portable storage & relative path resolution)
 *   - README-PORTABLE.txt  (end-user launch and settings instructions)
 *
 * Usage:
 *   node scripts/package-portable.mjs [--brand dojo] [--rid win-x64|osx-arm64|osx-x64|linux-x64]
 *                                     [--skip-samples] [--debug] [--skip-frontend] [--skip-sidecar]
 *                                     [--out dist/portable]
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(DESKTOP_ROOT, '..');
const SHELL_ROOT = join(REPO_ROOT, 'shell');
const TAURI_ROOT = join(DESKTOP_ROOT, 'src-tauri');

const RID_TO_TRIPLE = {
  'win-x64': { triple: 'x86_64-pc-windows-msvc', ext: '.exe' },
  'win-arm64': { triple: 'aarch64-pc-windows-msvc', ext: '.exe' },
  'osx-arm64': { triple: 'aarch64-apple-darwin', ext: '' },
  'osx-x64': { triple: 'x86_64-apple-darwin', ext: '' },
  'linux-x64': { triple: 'x86_64-unknown-linux-gnu', ext: '' },
  'linux-arm64': { triple: 'aarch64-unknown-linux-gnu', ext: '' },
};

function detectHostRid() {
  const { platform, arch } = process;
  if (platform === 'win32') return arch === 'arm64' ? 'win-arm64' : 'win-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'osx-arm64' : 'osx-x64';
  if (platform === 'linux') return arch === 'arm64' ? 'linux-arm64' : 'linux-x64';
  throw new Error(`Unsupported host platform: ${platform}/${arch}`);
}

function parseArgs(argv) {
  let rid = detectHostRid();
  let brand = 'dojo';
  let skipSamples = false;
  let debug = false;
  let skipFrontend = false;
  let skipSidecar = false;
  let outDir = join(DESKTOP_ROOT, 'dist', 'portable');

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rid' && argv[i + 1]) rid = argv[++i];
    else if (arg === '--brand' && argv[i + 1]) brand = argv[++i];
    else if (arg === '--skip-samples') skipSamples = true;
    else if (arg === '--debug') debug = true;
    else if (arg === '--skip-frontend') skipFrontend = true;
    else if (arg === '--skip-sidecar') skipSidecar = true;
    else if (arg === '--out' && argv[i + 1]) outDir = resolve(DESKTOP_ROOT, argv[++i]);
  }

  return { rid, brand, skipSamples, debug, skipFrontend, skipSidecar, outDir };
}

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

function psQuote(value) {
  return `'${value.replace(/'/g, "''")}'`;
}

function readProductName(resourcesDir) {
  try {
    const brandJson = JSON.parse(readFileSync(join(resourcesDir, 'deployment', 'brand.json'), 'utf8'));
    if (typeof brandJson?.product?.name === 'string' && brandJson.product.name.trim()) {
      return brandJson.product.name.trim();
    }
  } catch {
    // Fall back to generic label.
  }
  return 'Console Desktop';
}

function createArchive(parentDir, folderName) {
  if (process.platform === 'win32') {
    const zipPath = join(parentDir, `${folderName}.zip`);
    rmSync(zipPath, { force: true });
    run(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        `Compress-Archive -Path ${psQuote(join(parentDir, folderName))} -DestinationPath ${psQuote(zipPath)} -Force`,
      ],
      parentDir,
    );
    return zipPath;
  }

  const tarPath = join(parentDir, `${folderName}.tar.gz`);
  rmSync(tarPath, { force: true });
  run('tar', ['-czf', tarPath, '-C', parentDir, folderName], parentDir);
  return tarPath;
}

function ensureNpmDeps(dir, markerPackage) {
  const markerPath = join(dir, 'node_modules', ...markerPackage.split('/'));
  if (existsSync(markerPath)) return;
  const installCmd = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install';
  console.log(`Installing missing npm dependencies in ${dir} (npm ${installCmd})...`);
  run('npm', [installCmd], dir);
}

const opts = parseArgs(process.argv.slice(2));
const target = RID_TO_TRIPLE[opts.rid];
if (!target) {
  console.error(`Unknown --rid '${opts.rid}'. Supported: ${Object.keys(RID_TO_TRIPLE).join(', ')}`);
  process.exit(2);
}

const profile = opts.debug ? 'debug' : 'release';

if (!opts.skipFrontend) {
  console.log('1/4 Building Angular production shell...');
  ensureNpmDeps(SHELL_ROOT, '@angular/build');
  run('npm', ['run', 'build'], SHELL_ROOT);
}

if (!opts.skipSidecar) {
  console.log(`2/4 Publishing .NET 10 sidecar & staging resources (brand=${opts.brand}, rid=${opts.rid})...`);
  const sidecarArgs = [join(HERE, 'prepare-sidecar.mjs'), '--rid', opts.rid, '--brand', opts.brand];
  if (opts.skipSamples) sidecarArgs.push('--skip-samples');
  run(process.execPath, sidecarArgs, DESKTOP_ROOT);
}

console.log(`3/4 Building Tauri desktop binary (${profile}, --no-bundle)...`);
ensureNpmDeps(DESKTOP_ROOT, '@tauri-apps/cli');
const tauriCliJs = join(DESKTOP_ROOT, 'node_modules', '@tauri-apps', 'cli', 'tauri.js');
const tauriArgs = [tauriCliJs, 'build', '--no-bundle'];
if (opts.debug) tauriArgs.push('--debug');
run(process.execPath, tauriArgs, DESKTOP_ROOT);

const desktopBin = join(TAURI_ROOT, 'target', profile, `dojo-desktop${target.ext}`);
const sidecarBin = join(TAURI_ROOT, 'binaries', `dojo-host-${target.triple}${target.ext}`);
const resourcesDir = join(TAURI_ROOT, 'resources');

if (!existsSync(desktopBin)) {
  console.error(`Expected compiled Tauri executable at ${desktopBin}`);
  process.exit(1);
}
if (!existsSync(sidecarBin)) {
  console.error(`Expected staged .NET 10 sidecar at ${sidecarBin}`);
  process.exit(1);
}
if (!existsSync(join(resourcesDir, 'deployment', 'brand.json'))) {
  console.error(`Expected staged brand resources under ${resourcesDir}`);
  process.exit(1);
}

console.log('4/4 Assembling portable folder & archive...');
const folderName = `${opts.brand}-desktop-portable-${opts.rid}`;
const portableDir = join(opts.outDir, folderName);

rmSync(portableDir, { recursive: true, force: true });
mkdirSync(join(portableDir, 'data', 'workspaces'), { recursive: true });

const destDesktop = join(portableDir, `dojo-desktop${target.ext}`);
const destSidecar = join(portableDir, `dojo-host${target.ext}`);
copyFileSync(desktopBin, destDesktop);
copyFileSync(sidecarBin, destSidecar);
if (target.ext === '') {
  chmodSync(destDesktop, 0o755);
  chmodSync(destSidecar, 0o755);
}

cpSync(resourcesDir, join(portableDir, 'resources'), { recursive: true });
writeFileSync(
  join(portableDir, 'portable.marker'),
  'Portable mode enabled: settings and default workspaces are stored under ./data/.\n',
  'utf8',
);

const productName = readProductName(resourcesDir);
const launcherName = `dojo-desktop${target.ext}`;
writeFileSync(
  join(portableDir, 'README-PORTABLE.txt'),
  [
    `${productName} — Portable Desktop Edition (${opts.rid})`,
    '='.repeat(60),
    '',
    'No installer or administrator privileges are required. Everything needed to run',
    '(the embedded Angular UI, self-contained .NET 10 sidecar, brand bundle, and',
    'Knowledge Base templates) lives inside this folder.',
    '',
    'How to launch:',
    `  1. Keep ${launcherName}, dojo-host${target.ext}, resources/, and portable.marker together.`,
    `  2. Run ./${launcherName} (or double-click ${launcherName} on Windows).`,
    '',
    'Settings & folders:',
    '  - Click the Settings (gear) icon in the top bar (/settings) to configure:',
    '      * Sidecar / Host URL (blank = bundled local sidecar; or point at a shared host URL)',
    '      * Knowledge Base workspace folder (default in portable mode: ./data/workspaces)',
    '      * Knowledge Base catalog folder (optional local or SharePoint/OneDrive-synced folder)',
    '  - Settings are persisted inside ./data/desktop-settings.json so the folder stays portable.',
    '',
  ].join('\n'),
  'utf8',
);

const archivePath = createArchive(opts.outDir, folderName);
const sha256 = createHash('sha256').update(readFileSync(archivePath)).digest('hex');
writeFileSync(`${archivePath}.sha256`, `${sha256}  ${folderName}${archivePath.endsWith('.zip') ? '.zip' : '.tar.gz'}\n`, 'utf8');

const sizeMb = (statSync(archivePath).size / (1024 * 1024)).toFixed(2);
console.log('');
console.log(`Portable folder:  ${portableDir}`);
console.log(`Portable archive: ${archivePath} (${sizeMb} MB)`);
console.log(`SHA-256:          ${sha256}`);
