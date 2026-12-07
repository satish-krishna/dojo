import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const WIN_SHELL_CMDS = new Set(['npm', 'npx']);
const GITHUB_NPM_AUTH_RE = /^\s*\/\/npm\.pkg\.github\.com\/:_authToken\s*=/m;
const TOKEN_ENV_VARS = [
  'SHOKUNIN_NUGET_TOKEN',
  'SHOKUNIN_PACKAGES_TOKEN',
  'NUGET_TOKEN',
  'NODE_AUTH_TOKEN',
  'GITHUB_PACKAGES_TOKEN',
];

function findEnvKeyCaseInsensitive(env, targetLower) {
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === targetLower) {
      return key;
    }
  }
  return undefined;
}

/**
 * Resolves a GitHub Packages read token from the environment for authenticating
 * `@satish-krishna/*` npm packages and `Shokunin.*` / `Kata.*` NuGet packages.
 */
export function resolveGitHubPackagesToken(env = process.env) {
  for (const key of TOKEN_ENV_VARS) {
    const value = env[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return '';
}

/**
 * Prepares the child-process environment for `npm`, `npx`, and `dotnet` commands so
 * a single `SHOKUNIN_NUGET_TOKEN` (or fallback GitHub Packages token) authenticates
 * both NuGet (`host/NuGet.config`) and GitHub Packages npm (`@satish-krishna/*`)
 * without writing raw secrets to tracked files or clobbering existing user `.npmrc` settings.
 */
export function prepareCommandEnv(
  cmd,
  {
    env = process.env,
    homeDir = homedir(),
    tempRoot = tmpdir(),
    exists = existsSync,
    readFile = readFileSync,
    writeFile = writeFileSync,
    makeTempDir = mkdtempSync,
    removeDir = rmSync,
  } = {},
) {
  const token = resolveGitHubPackagesToken(env);
  if (!token) {
    return { env, cleanup: () => {} };
  }

  const childEnv = { ...env };
  if (!childEnv.SHOKUNIN_NUGET_TOKEN) {
    childEnv.SHOKUNIN_NUGET_TOKEN = token;
  }

  if (!WIN_SHELL_CMDS.has(cmd)) {
    return { env: childEnv, cleanup: () => {} };
  }

  if (!childEnv.NODE_AUTH_TOKEN) {
    childEnv.NODE_AUTH_TOKEN = token;
  }

  const userConfigKey = findEnvKeyCaseInsensitive(childEnv, 'npm_config_userconfig');
  const existingRcPath = (userConfigKey && childEnv[userConfigKey]) || join(homeDir, '.npmrc');
  let existingContent = '';
  if (existingRcPath && exists(existingRcPath)) {
    try {
      existingContent = readFile(existingRcPath, 'utf8');
    } catch {
      existingContent = '';
    }
  }

  if (GITHUB_NPM_AUTH_RE.test(existingContent)) {
    return { env: childEnv, cleanup: () => {} };
  }

  const tempDir = makeTempDir(join(tempRoot, 'dojo-npmrc-'));
  const tempRcPath = join(tempDir, '.npmrc');
  const prefix = existingContent.trimEnd();
  const merged = `${prefix ? `${prefix}\n` : ''}//npm.pkg.github.com/:_authToken=\${DOJO_GITHUB_PACKAGES_TOKEN}\n`;
  writeFile(tempRcPath, merged, { encoding: 'utf8', mode: 0o600 });

  if (userConfigKey && userConfigKey !== 'NPM_CONFIG_USERCONFIG') {
    delete childEnv[userConfigKey];
  }
  childEnv.NPM_CONFIG_USERCONFIG = tempRcPath;
  childEnv.DOJO_GITHUB_PACKAGES_TOKEN = token;

  return {
    env: childEnv,
    cleanup: () => {
      try {
        removeDir(tempDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of temporary npmrc directory.
      }
    },
  };
}

/**
 * Resolves how a command should be spawned across Windows and POSIX without
 * passing `shell: true` for real executables (such as `C:\Program Files\nodejs\node.exe`,
 * `dotnet`, `cargo`, or `powershell`) whose paths or arguments may contain spaces.
 */
export function resolveSpawnSpec(
  cmd,
  args,
  { platform = process.platform, env = process.env, execPath = process.execPath, exists = existsSync } = {},
) {
  if (platform === 'win32' && WIN_SHELL_CMDS.has(cmd)) {
    const npmExecPath = env.npm_execpath;
    if (cmd === 'npm' && npmExecPath && /\.[cm]?js$/i.test(npmExecPath) && exists(npmExecPath)) {
      return { file: execPath, args: [npmExecPath, ...args], shell: false };
    }
    const quotedArgs = args.map((arg) => (/[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg));
    return { file: cmd, args: quotedArgs, shell: true };
  }
  return { file: cmd, args, shell: false };
}

export function runCommand(cmd, args, cwd) {
  const { env, cleanup } = prepareCommandEnv(cmd);
  try {
    const spec = resolveSpawnSpec(cmd, args, { env });
    execFileSync(spec.file, spec.args, {
      cwd,
      env,
      stdio: 'inherit',
      shell: spec.shell,
    });
  } finally {
    cleanup();
  }
}

export function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function hasMissingNpmDeps(dir, markerPackage, { exists = existsSync, readFile = readFileSync } = {}) {
  const markerPath = join(dir, 'node_modules', ...markerPackage.split('/'));
  if (!exists(markerPath)) {
    return true;
  }
  const pkgPath = join(dir, 'package.json');
  if (!exists(pkgPath)) {
    return false;
  }
  try {
    const pkg = JSON.parse(readFile(pkgPath, 'utf8'));
    const declared = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
    for (const name of declared) {
      if (!exists(join(dir, 'node_modules', ...name.split('/')))) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

export function ensureNpmDeps(dir, markerPackage, force = false) {
  if (!force && !hasMissingNpmDeps(dir, markerPackage)) {
    return;
  }
  const installCmd = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install';
  console.log(`Installing npm dependencies in ${dir} (npm ${installCmd})...`);
  runCommand('npm', [installCmd], dir);
}
