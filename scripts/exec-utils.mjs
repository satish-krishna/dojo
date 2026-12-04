import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const WIN_SHELL_CMDS = new Set(['npm', 'npx']);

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
  const spec = resolveSpawnSpec(cmd, args);
  execFileSync(spec.file, spec.args, {
    cwd,
    stdio: 'inherit',
    shell: spec.shell,
  });
}

export function psQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

export function ensureNpmDeps(dir, markerPackage, force = false) {
  const markerPath = join(dir, 'node_modules', ...markerPackage.split('/'));
  if (!force && existsSync(markerPath)) {
    return;
  }
  const installCmd = existsSync(join(dir, 'package-lock.json')) ? 'ci' : 'install';
  console.log(`Installing npm dependencies in ${dir} (npm ${installCmd})...`);
  runCommand('npm', [installCmd], dir);
}
