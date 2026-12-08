import { DestroyRef, EnvironmentInjector, createEnvironmentInjector, type Type } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { DOJO_NAV } from '@satish-krishna/dojo-shell-contract';
import { KataRunnerScreen, provideKataRunner, type KataRunnerHost } from '@satish-krishna/kata-runner';
import { filter, map, startWith } from 'rxjs';
import {
  AGENT_RUNS_MODULE_ID,
  createDojoKataRunnerBackend,
  ensureKataRunnerStylesheet,
  kataNotifier,
} from '../../shared/kata/dojo-kata-runner';

export { AGENT_RUNS_MODULE_ID };

export interface AgentRunsMount {
  readonly component: Type<unknown>;
  readonly environmentInjector: EnvironmentInjector;
}

const cachedInjectors = new WeakMap<EnvironmentInjector, EnvironmentInjector>();

/** The run id in the shell's URL (`/agent-runs/<id>`), or null on the module's own page. */
export function runIdFromUrl(url: string): string | null {
  const [first, second] = url.split(/[?#]/)[0].split('/').filter(Boolean);
  return first === AGENT_RUNS_MODULE_ID && second ? decodeURIComponent(second) : null;
}

function getOrCreateInjector(parentInjector: EnvironmentInjector): EnvironmentInjector {
  const existing = cachedInjectors.get(parentInjector);
  if (existing) return existing;

  const nav = parentInjector.get(DOJO_NAV);
  const router = parentInjector.get(Router);
  const parentDestroy = parentInjector.get(DestroyRef);
  const backend = createDojoKataRunnerBackend(parentInjector);

  const selectedRunId = toSignal(
    router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => runIdFromUrl(router.url)),
      startWith(runIdFromUrl(router.url)),
    ),
    { initialValue: runIdFromUrl(router.url), injector: parentInjector },
  );

  const host: KataRunnerHost = {
    selectedRunId,
    onRunSelected: (runId) => {
      void nav.navigate({
        target: 'module',
        moduleId: AGENT_RUNS_MODULE_ID,
        ...(runId ? { path: runId } : {}),
      });
    },
    notify: kataNotifier(parentInjector, AGENT_RUNS_MODULE_ID),
  };

  const injector = createEnvironmentInjector(
    [provideKataRunner({ backend, host })],
    parentInjector,
  );
  cachedInjectors.set(parentInjector, injector);
  parentDestroy.onDestroy(() => {
    cachedInjectors.delete(parentInjector);
    injector.destroy();
  });
  return injector;
}

/** Mounts Kata's run screen (the `@satish-krishna/kata-runner` package) over Dojo's agent-runs API. */
export async function loadAgentRunsModule(
  parentInjector: EnvironmentInjector,
): Promise<AgentRunsMount> {
  ensureKataRunnerStylesheet();
  return { component: KataRunnerScreen, environmentInjector: getOrCreateInjector(parentInjector) };
}
