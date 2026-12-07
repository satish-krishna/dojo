#!/usr/bin/env node
/**
 * Publishes the .NET 10 Dojo.Host as a self-contained single-file sidecar executable
 * into desktop/src-tauri/binaries/dojo-host-<target-triple>[.exe], the kata binary Kata.Workflows ships into
 * desktop/src-tauri/binaries/kata-<target-triple>[.exe], and stages the active
 * brand deployment and Knowledge Base templates into desktop/src-tauri/resources/.
 *
 * Usage:
 *   node scripts/prepare-sidecar.mjs [--rid win-x64|osx-arm64|osx-x64|linux-x64] [--brand dojo] [--skip-samples]
 */
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCommand as run } from '../../scripts/exec-utils.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, '..');
const REPO_ROOT = resolve(DESKTOP_ROOT, '..');
const HOST_CSPROJ = join(REPO_ROOT, 'host', 'Dojo.Host', 'Dojo.Host.csproj');
const BINARIES_DIR = join(DESKTOP_ROOT, 'src-tauri', 'binaries');
const RESOURCES_DIR = join(DESKTOP_ROOT, 'src-tauri', 'resources');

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

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--rid' && argv[i + 1]) rid = argv[++i];
    else if (arg === '--brand' && argv[i + 1]) brand = argv[++i];
    else if (arg === '--skip-samples') skipSamples = true;
  }

  return { rid, brand, skipSamples };
}

const { rid, brand, skipSamples } = parseArgs(process.argv.slice(2));
const target = RID_TO_TRIPLE[rid];
if (!target) {
  console.error(`Unknown --rid '${rid}'. Supported: ${Object.keys(RID_TO_TRIPLE).join(', ')}`);
  process.exit(2);
}

const brandDir = join(REPO_ROOT, 'shell', 'deployments', brand);
if (!existsSync(brandDir)) {
  console.error(`Brand bundle not found at ${brandDir}`);
  process.exit(2);
}

console.log(`Publishing .NET 10 sidecar (RID=${rid}, triple=${target.triple}, brand=${brand})...`);

const publishTmp = mkdtempSync(join(tmpdir(), 'dojo-host-sidecar-'));
try {
  run(
    'dotnet',
    [
      'publish',
      HOST_CSPROJ,
      '-c',
      'Release',
      '-r',
      rid,
      '--self-contained',
      'true',
      '-p:PublishSingleFile=true',
      '-p:IncludeNativeLibrariesForSelfExtract=true',
      '-p:DebugSymbols=false',
      '-p:DebugType=none',
      '-o',
      publishTmp,
    ],
    REPO_ROOT,
  );

  const builtExe = join(publishTmp, `Dojo.Host${target.ext}`);
  if (!existsSync(builtExe)) {
    throw new Error(`Expected published sidecar at ${builtExe}, but it was not produced.`);
  }

  mkdirSync(BINARIES_DIR, { recursive: true });
  const destSidecar = join(BINARIES_DIR, `dojo-host-${target.triple}${target.ext}`);
  copyFileSync(builtExe, destSidecar);
  if (target.ext === '') {
    chmodSync(destSidecar, 0o755);
  }
  console.log(`Staged sidecar: ${destSidecar}`);

  // Kata.Workflows ships the kata binary; the publish keeps it out of the single file (Dojo.Host.csproj), and Tauri
  // installs it beside the sidecar as a second externalBin, where the host finds it.
  const builtKata = join(publishTmp, `kata${target.ext}`);
  if (!existsSync(builtKata)) {
    throw new Error(`Expected the kata binary beside the published sidecar at ${builtKata}, but it was not produced.`);
  }
  const destKata = join(BINARIES_DIR, `kata-${target.triple}${target.ext}`);
  copyFileSync(builtKata, destKata);
  if (target.ext === '') {
    chmodSync(destKata, 0o755);
  }
  console.log(`Staged kata: ${destKata}`);

  // Stage white-labelled deployment bundle and Knowledge Base templates/skills.
  rmSync(RESOURCES_DIR, { recursive: true, force: true });
  mkdirSync(RESOURCES_DIR, { recursive: true });

  cpSync(brandDir, join(RESOURCES_DIR, 'deployment'), { recursive: true });
  cpSync(join(REPO_ROOT, 'shell', 'deployments'), join(RESOURCES_DIR, 'deployments'), { recursive: true });
  cpSync(join(REPO_ROOT, 'knowledge', 'templates'), join(RESOURCES_DIR, 'knowledge', 'templates'), { recursive: true });
  cpSync(join(REPO_ROOT, 'knowledge', 'skills'), join(RESOURCES_DIR, 'knowledge', 'skills'), { recursive: true });
  cpSync(join(REPO_ROOT, 'knowledge', 'schemas'), join(RESOURCES_DIR, 'knowledge', 'schemas'), { recursive: true });
  if (existsSync(join(REPO_ROOT, 'knowledge', 'catalog'))) {
    cpSync(join(REPO_ROOT, 'knowledge', 'catalog'), join(RESOURCES_DIR, 'knowledge', 'catalog'), { recursive: true });
  }
  // Dojo's own context folder is the one source of its Knowledge Base entry: stage it as it is, as catalog system dojo.
  if (existsSync(join(REPO_ROOT, 'intent', 'dojo', 'context', 'dojo'))) {
    cpSync(join(REPO_ROOT, 'intent', 'dojo', 'context', 'dojo'), join(RESOURCES_DIR, 'knowledge', 'catalog', 'systems', 'dojo'), { recursive: true });
  }

  if (!skipSamples) {
    cpSync(join(REPO_ROOT, 'knowledge', 'samples'), join(RESOURCES_DIR, 'knowledge', 'samples'), { recursive: true });
  }

  console.log(`Staged desktop resources in ${RESOURCES_DIR} (brand=${brand}, samples=${!skipSamples}).`);
} finally {
  rmSync(publishTmp, { recursive: true, force: true });
}
