import { DestroyRef, EnvironmentInjector, computed, createEnvironmentInjector, type Type } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import {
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
import { CHANGES_MODULE_ID, changesLocation, type ChangesLocation } from './changes-location';
import { ChangesPage } from './changes-page/changes-page';
import { DojoKataChangesBackend } from './dojo-kata-changes-backend';
import { RepoChangesOperations } from './repo-changes.operations';

export { CHANGES_MODULE_ID, changesLocation };
export type { ChangesLocation };

export interface ChangesMount {
  readonly component: Type<unknown>;
  readonly environmentInjector: EnvironmentInjector;
}

const cachedInjectors = new WeakMap<EnvironmentInjector, EnvironmentInjector>();

function sameChange(a: KataChangeRef | null, b: KataChangeRef | null): boolean {
  return a?.system === b?.system && a?.change === b?.change;
}

function getOrCreateInjector(parentInjector: EnvironmentInjector): EnvironmentInjector {
  const existing = cachedInjectors.get(parentInjector);
  if (existing) return existing;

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
  const folder = computed(() => location().repoId);
  const selected = computed(() => location().change, { equal: sameChange });

  const go = (repoId: string | null, change: KataChangeRef | null): void => {
    const commands = repoId ? [`/${CHANGES_MODULE_ID}`, repoId] : [`/${CHANGES_MODULE_ID}`];
    void router.navigate(commands, {
      queryParams: change ? { change: `${change.system}/${change.change}` } : {},
    });
  };

  const host: KataChangesHost = {
    folder,
    selected,
    // Switching repositories navigates back to /changes where the user can clone a new URL or open another repo.
    pickFolder: async () => {
      go(null, null);
      return null;
    },
    onFolderOpened: (repoId) => {
      if (repoId !== location().repoId) go(repoId, null);
    },
    onChangeSelected: (change) => {
      if (!sameChange(change, location().change)) go(location().repoId, change);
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
 * Mounts the Hoshin SDLC Changes module (`ChangesPage` + `KataChangesScreen` from `@satish-krishna/kata-runner`)
 * over repositories cloned into `<dataDir>/repos/`.
 */
export async function loadChangesModule(parentInjector: EnvironmentInjector): Promise<ChangesMount> {
  ensureKataRunnerStylesheet();
  return { component: ChangesPage, environmentInjector: getOrCreateInjector(parentInjector) };
}
