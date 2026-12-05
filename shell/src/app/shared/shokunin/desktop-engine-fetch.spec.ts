import { describe, expect, it } from 'vitest';
import type { InvokeArgs } from '@tauri-apps/api/core';
import { createDesktopEngineFetch } from './desktop-engine-fetch';

describe('createDesktopEngineFetch', () => {
  it('sends the path, method and string body through sidecar_fetch and rebuilds the response', async () => {
    const calls: { cmd: string; args?: InvokeArgs }[] = [];
    const engineFetch = createDesktopEngineFetch(async <T>(cmd: string, args?: InvokeArgs) => {
      calls.push({ cmd, args });
      return { status: 202, contentType: 'application/json', body: '{"commandId":"c-1"}' } as T;
    });

    const response = await engineFetch(
      'http://127.0.0.1:5123/api/modules/workflows/v1/entities/e-1/commands?x=1',
      {
        method: 'post',
        headers: { 'Content-Type': 'application/json' },
        body: '{"event":"go"}',
      },
    );

    expect(calls).toEqual([
      {
        cmd: 'sidecar_fetch',
        args: {
          method: 'POST',
          path: '/api/modules/workflows/v1/entities/e-1/commands?x=1',
          body: '{"event":"go"}',
          contentType: 'application/json',
        },
      },
    ]);
    expect(response.status).toBe(202);
    expect(await response.json()).toEqual({ commandId: 'c-1' });
  });

  it('returns an empty body for 204 and refuses non-string bodies', async () => {
    const engineFetch = createDesktopEngineFetch(
      async <T>() => ({ status: 204, contentType: null, body: '' }) as T,
    );
    const empty = await engineFetch('/api/modules/workflows/v1/definitions/x/versions/1', {
      method: 'DELETE',
    });
    expect(empty.status).toBe(204);
    expect(await empty.text()).toBe('');

    await expect(
      engineFetch('/api/workflows/drafts', { method: 'POST', body: new Blob(['x']) }),
    ).rejects.toThrow(/string bodies/);
  });
});
