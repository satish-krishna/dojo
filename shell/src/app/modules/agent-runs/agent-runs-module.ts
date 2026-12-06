import {
  DestroyRef,
  EnvironmentInjector,
  createEnvironmentInjector,
  type Type,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import {
  DOJO_EVENT_BUS,
  DOJO_NAV,
  type DojoEventSeverity,
} from '@satish-krishna/dojo-shell-contract';
import {
  KataRunnerScreen,
  provideKataRunner,
  type KataRunnerHost,
} from '@satish-krishna/kata-runner';
import { Observable, filter, map, startWith } from 'rxjs';
import { DesktopSettingsOperations } from '../../operations/desktop-settings.operations';
import { EVENT_SOURCE_FACTORY } from '../../shell-contract';
import { AgentRunsOperations } from './agent-runs.operations';
import { DojoKataRunnerBackend } from './dojo-kata-runner-backend';

export const AGENT_RUNS_MODULE_ID = 'agent-runs';

export interface AgentRunsMount {
  readonly component: Type<unknown>;
  readonly environmentInjector: EnvironmentInjector;
}

const STYLESHEET_ID = 'dojo-kata-runner-css';
const cachedInjectors = new WeakMap<EnvironmentInjector, EnvironmentInjector>();

const SEVERITY: Readonly<Record<'info' | 'success' | 'error', DojoEventSeverity>> = {
  info: 'info',
  success: 'success',
  error: 'error',
};

/** The run id in the shell's URL (`/agent-runs/<id>`), or null on the module's own page. */
export function runIdFromUrl(url: string): string | null {
  const [first, second] = url.split(/[?#]/)[0].split('/').filter(Boolean);
  return first === AGENT_RUNS_MODULE_ID && second ? decodeURIComponent(second) : null;
}

function ensureStylesheet(): void {
  const doc = globalThis.document;
  if (!doc?.head || doc.getElementById(STYLESHEET_ID)) return;
  const link = doc.createElement('link');
  link.id = STYLESHEET_ID;
  link.rel = 'stylesheet';
  link.href = 'kata-runner.css';
  doc.head.appendChild(link);
}

function getOrCreateInjector(parentInjector: EnvironmentInjector): EnvironmentInjector {
  const existing = cachedInjectors.get(parentInjector);
  if (existing) return existing;

  const bus = parentInjector.get(DOJO_EVENT_BUS);
  const nav = parentInjector.get(DOJO_NAV);
  const router = parentInjector.get(Router);
  const settings = parentInjector.get(DesktopSettingsOperations);
  const parentDestroy = parentInjector.get(DestroyRef);

  // The desktop wrapper talks to its sidecar; a browser either names a host in its settings or uses its own origin.
  let apiOrigin = '';
  void settings
    .load()
    .then((snap) => {
      apiOrigin = snap.isDesktop
        ? snap.activeSidecarUrl
        : snap.settings.sidecarUrl.trim().replace(/\/+$/, '');
    })
    .catch(() => {
      // Same-origin fallback remains active.
    });

  const hostChanges = new Observable<unknown>((subscriber) => {
    let open = true;
    bus.on(`${AGENT_RUNS_MODULE_ID}.*`, (event) => open && subscriber.next(event), parentDestroy);
    return () => {
      open = false;
    };
  });

  const backend = new DojoKataRunnerBackend({
    operations: parentInjector.get(AgentRunsOperations),
    eventSource: parentInjector.get(EVENT_SOURCE_FACTORY),
    apiOrigin: () => apiOrigin,
    hostChanges,
  });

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
    notify: (message) => {
      bus.publish({
        type: 'module.notification',
        sourceModule: AGENT_RUNS_MODULE_ID,
        payload: { title: message.title, detail: message.detail },
        notification: {
          title: message.title,
          detail: message.detail,
          severity: SEVERITY[message.level],
        },
      });
    },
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
  ensureStylesheet();
  return { component: KataRunnerScreen, environmentInjector: getOrCreateInjector(parentInjector) };
}
