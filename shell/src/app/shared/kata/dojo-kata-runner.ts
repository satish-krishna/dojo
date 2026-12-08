import { DestroyRef, type EnvironmentInjector } from '@angular/core';
import { DOJO_EVENT_BUS, type DojoEventSeverity } from '@satish-krishna/dojo-shell-contract';
import type { KataRunnerHost } from '@satish-krishna/kata-runner';
import { Observable } from 'rxjs';
import { DesktopSettingsOperations } from '../../operations/desktop-settings.operations';
import { EVENT_SOURCE_FACTORY } from '../../shell-contract';
import { AgentRunsOperations } from './agent-runs.operations';
import { DojoKataRunnerBackend } from './dojo-kata-runner-backend';

/*
 * What the modules that host Kata's screens (the `@satish-krishna/kata-runner` package) share: the run backend over
 * Dojo's agent-runs API, the package's stylesheet, and its notices on the shell's event bus. The agent runs module hosts
 * the run screen; the changes module hosts the change screens, whose runs are agent runs too.
 */

/** The module whose events say that a run started, changed state or ended. */
export const AGENT_RUNS_MODULE_ID = 'agent-runs';

const STYLESHEET_ID = 'dojo-kata-runner-css';

const SEVERITY: Readonly<Record<'info' | 'success' | 'error', DojoEventSeverity>> = {
  info: 'info',
  success: 'success',
  error: 'error',
};

/** Loads the package's styles (the lazy `kata-runner.css` bundle) once. */
export function ensureKataRunnerStylesheet(): void {
  const doc = globalThis.document;
  if (!doc?.head || doc.getElementById(STYLESHEET_ID)) return;
  const link = doc.createElement('link');
  link.id = STYLESHEET_ID;
  link.rel = 'stylesheet';
  link.href = 'kata-runner.css';
  doc.head.appendChild(link);
}

/**
 * The run backend over Dojo's agent-runs API. The desktop wrapper talks to its sidecar; a browser either names a host in
 * its settings or uses its own origin, which is what a run's event stream is read from.
 */
export function createDojoKataRunnerBackend(parentInjector: EnvironmentInjector): DojoKataRunnerBackend {
  const bus = parentInjector.get(DOJO_EVENT_BUS);
  const settings = parentInjector.get(DesktopSettingsOperations);
  const parentDestroy = parentInjector.get(DestroyRef);

  let apiOrigin = '';
  void settings
    .load()
    .then((snap) => {
      apiOrigin = snap.isDesktop ? snap.activeSidecarUrl : snap.settings.sidecarUrl.trim().replace(/\/+$/, '');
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

  return new DojoKataRunnerBackend({
    operations: parentInjector.get(AgentRunsOperations),
    eventSource: parentInjector.get(EVENT_SOURCE_FACTORY),
    apiOrigin: () => apiOrigin,
    hostChanges,
  });
}

/** A notice from Kata's screens, as a notification on the shell's event bus from `sourceModule`. */
export function kataNotifier(parentInjector: EnvironmentInjector, sourceModule: string): KataRunnerHost['notify'] {
  const bus = parentInjector.get(DOJO_EVENT_BUS);
  return (message) => {
    bus.publish({
      type: 'module.notification',
      sourceModule,
      payload: { title: message.title, detail: message.detail },
      notification: { title: message.title, detail: message.detail, severity: SEVERITY[message.level] },
    });
  };
}
