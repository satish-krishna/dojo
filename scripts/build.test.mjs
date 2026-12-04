import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { psQuote, resolveSpawnSpec } from './exec-utils.mjs';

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
