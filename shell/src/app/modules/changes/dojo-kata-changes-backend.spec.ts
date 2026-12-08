import { describe, expect, it, vi } from 'vitest';
import { changesLocation } from './changes-module';
import { DojoKataChangesBackend, NO_SOURCE_MESSAGE } from './dojo-kata-changes-backend';
import type { RepoChangesOperations } from './repo-changes.operations';

function operations(): RepoChangesOperations {
  return {
    ready: vi.fn(async () => ({ kind: 'ready' })),
    repo: vi.fn(async (systemId: string) => ({ root: `/host/repos/${systemId}/work`, branch: 'main', systems: [] })),
    show: vi.fn(async () => ({})),
    set: vi.fn(async () => ({})),
    check: vi.fn(async () => []),
    context: vi.fn(async () => []),
    diff: vi.fn(async () => ({})),
    runSpec: vi.fn(async () => ({})),
  } as unknown as RepoChangesOperations;
}

describe('DojoKataChangesBackend', () => {
  it('names the repository source by its system id and ignores the root the screens pass back', async () => {
    const ops = operations();
    const backend = new DojoKataChangesBackend(ops);
    await backend.repo('greeter');
    await backend.show('/somewhere/else', 'demo', 'greet-by-name');
    await backend.set('/somewhere/else', 'demo', 'greet-by-name', 'acceptPlan');
    await backend.runSpec('/somewhere/else', { kind: 'context', system: 'demo' });
    await backend.context('/somewhere/else');
    await backend.diff('/somewhere/else', 'demo', 'greet-by-name');
    expect(ops.context).toHaveBeenCalledWith('greeter');
    expect(ops.diff).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name');
    expect(ops.show).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name');
    expect(ops.set).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name', 'acceptPlan');
    expect(ops.runSpec).toHaveBeenCalledWith('greeter', { kind: 'context', system: 'demo' });
  });

  it('asks for a source when none is open, and turns a transport error into an Error', async () => {
    const ops = operations();
    (ops.repo as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ message: 'Sign in to start or steer a run.' });
    const backend = new DojoKataChangesBackend(ops);
    await expect(backend.ready(null)).rejects.toThrow(NO_SOURCE_MESSAGE);
    await expect(backend.show('/r', 'demo', 'x')).rejects.toThrow(NO_SOURCE_MESSAGE);
    await expect(backend.repo('greeter')).rejects.toThrow('Sign in to start or steer a run.');
  });
});

describe('changesLocation', () => {
  it('reads the source from the path and the change from the query', () => {
    expect(changesLocation('/changes/greeter?change=demo/greet-by-name')).toEqual({
      systemId: 'greeter',
      change: { system: 'demo', change: 'greet-by-name' },
    });
    expect(changesLocation('/changes')).toEqual({ systemId: null, change: null });
    expect(changesLocation('/changes/greeter?change=broken')).toEqual({ systemId: 'greeter', change: null });
    expect(changesLocation('/agent-runs/r1')).toEqual({ systemId: null, change: null });
  });
});
