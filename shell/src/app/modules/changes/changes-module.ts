import { DestroyRef, EnvironmentInjector, computed, createEnvironmentInjector, type Type } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { DOJO_NAV } from '@satish-krishna/dojo-shell-contract';
import {
  KataChangesScreen,
  provideKataChanges,
  type KataChangeRef,
  type KataChangesHost,
} from '@satish-krishna/kata-runner';
import { filter, map, startWith } from 'rxjs';
import {
  createDojoKataRunnerBackend,
  ensureKataRunnerStylesheet,
  kataNotifier,
} from '../../shared/kata/dojo-kata-runner';
import { DojoKataChangesBackend } from './dojo-kata-changes-backend';
import { RepoChangesOperations } from './repo-changes.operations';

export const CHANGES_MODULE_ID = 'changes';

export interface ChangesMount {
  readonly component: Type<unknown>;
  readonly environmentInjector: EnvironmentInjector;
}

/** Where the change screens stand: the repository source (`/changes/<systemId>`) and the change (`?change=<system>/<change>`). */
export interface ChangesLocation {
  readonly systemId: string | null;
  readonly change: KataChangeRef | null;
}

const cachedInjectors = new WeakMap<EnvironmentInjector, EnvironmentInjector>();

/** Reads the source and change from the shell's URL. */
export function changesLocation(url: string): ChangesLocation {
  const [path, query = ''] = url.split('#')[0].split('?');
  const [first, second] = path.split('/').filter(Boolean);
  const systemId = first === CHANGES_MODULE_ID && second ? decodeURIComponent(second) : null;
  const raw = new URLSearchParams(query).get('change');
  const slash = raw ? raw.indexOf('/') : -1;
  const change =
    raw && slash > 0 && slash < raw.length - 1 ? { system: raw.slice(0, slash), change: raw.slice(slash + 1) } : null;
  return { systemId, change };
}

function sameChange(a: KataChangeRef | null, b: KataChangeRef | null): boolean {
  return a?.system === b?.system && a?.change === b?.change;
}

function getOrCreateInjector(parentInjector: EnvironmentInjector): EnvironmentInjector {
  const existing = cachedInjectors.get(parentInjector);
  if (existing) return existing;

  const nav = parentInjector.get(DOJO_NAV);
  const router = parentInjector.get(Router);
  const parentDestroy = parentInjector.get(DestroyRef);

  const location = toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => changesLocation(router.url)),
      startWith(changesLocation(router.url)),
    ),
    { initialValue: changesLocation(router.url), injector: parentInjector },
  );
  const folder = computed(() => location().systemId);
  const selected = computed(() => location().change, { equal: sameChange });

  const go = (systemId: string | null, change: KataChangeRef | null): void => {
    const commands = systemId ? [`/${CHANGES_MODULE_ID}`, systemId] : [`/${CHANGES_MODULE_ID}`];
    void router.navigate(commands, {
      queryParams: change ? { change: `${change.system}/${change.change}` } : {},
    });
  };

  const host: KataChangesHost = {
    folder,
    selected,
    // A repository source is opened from the Knowledge Base, which knows the sources; the screens' folder is its id.
    pickFolder: async () => {
      await nav.navigate({ target: 'module', moduleId: 'knowledge' });
      return null;
    },
    onFolderOpened: (systemId) => {
      if (systemId !== location().systemId) go(systemId, null);
    },
    onChangeSelected: (change) => {
      if (!sameChange(change, location().change)) go(location().systemId, change);
    },
    notify: kataNotifier(parentInjector, CHANGES_MODULE_ID),
  };

  const injector = createEnvironmentInjector(
    [
      provideKataChanges({
        backend: new DojoKataChangesBackend(parentInjector.get(RepoChangesOperations)),
        runner: createDojoKataRunnerBackend(parentInjector),
        host,
      }),
    ],
    parentInjector,
  );
  cachedInjectors.set(parentInjector, injector);
  parentDestroy.onDestroy(() => {
    cachedInjectors.delete(parentInjector);
    injector.destroy();
  });
  return injector;
}

/**
 * Mounts Kata's change screens (`KataChangesScreen` from `@satish-krishna/kata-runner`) over a repository Knowledge Base
 * source: its hoshin changes, their documents and checks, and the runs of the hoshin skills, which are agent runs.
 */
export async function loadChangesModule(parentInjector: EnvironmentInjector): Promise<ChangesMount> {
  ensureKataRunnerStylesheet();
  return { component: KataChangesScreen, environmentInjector: getOrCreateInjector(parentInjector) };
}
