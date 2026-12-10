import type { KataChangeRef } from '@satish-krishna/kata-runner';

export const CHANGES_MODULE_ID = 'changes';

/** Where the change screens stand: the cloned repository (`/changes/<repoId>`) and the change (`?change=<system>/<change>`). */
export interface ChangesLocation {
  readonly repoId: string | null;
  readonly change: KataChangeRef | null;
}

/** Reads the cloned repository id and change from the shell's URL. */
export function changesLocation(url: string): ChangesLocation {
  const [path, query = ''] = url.split('#')[0].split('?');
  const [first, second] = path.split('/').filter(Boolean);
  const repoId = first === CHANGES_MODULE_ID && second ? decodeURIComponent(second) : null;
  const raw = new URLSearchParams(query).get('change');
  const slash = raw ? raw.indexOf('/') : -1;
  const change =
    raw && slash > 0 && slash < raw.length - 1 ? { system: raw.slice(0, slash), change: raw.slice(slash + 1) } : null;
  return { repoId, change };
}
