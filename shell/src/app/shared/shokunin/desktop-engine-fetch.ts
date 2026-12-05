import type { InvokeFn } from '../../transport/ipc.transport';

/** What the desktop app's `sidecar_fetch` command returns for one forwarded request. */
interface SidecarFetchResponse {
  readonly status: number;
  readonly contentType: string | null;
  readonly body: string;
}

/**
 * A `fetch` for the workflow engine modules on the desktop: it sends each request through the desktop app's
 * `sidecar_fetch` command instead of straight to the local host, so the request reaches the host as the person at the
 * desktop. The desktop app holds the per-launch secret that marks the person; the window never sees it, and a direct
 * `fetch` from the window would arrive as an agent, which may only read.
 *
 * Only string bodies are supported, which is all the engine client and the draft staging send.
 */
export function createDesktopEngineFetch(invokeFn: InvokeFn): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      'http://local',
    );
    const method = (
      init?.method ?? (input instanceof Request ? input.method : 'GET')
    ).toUpperCase();
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );

    if (init?.body !== undefined && init.body !== null && typeof init.body !== 'string') {
      throw new TypeError('The desktop engine fetch forwards string bodies only.');
    }

    const result = await invokeFn<SidecarFetchResponse>('sidecar_fetch', {
      method,
      path: `${url.pathname}${url.search}`,
      body: typeof init?.body === 'string' ? init.body : null,
      contentType: headers.get('Content-Type'),
    });

    const noBody = result.status === 204 || result.status === 304 || result.body.length === 0;
    return new Response(noBody ? null : result.body, {
      status: result.status,
      headers: result.contentType ? { 'Content-Type': result.contentType } : undefined,
    });
  };
}
