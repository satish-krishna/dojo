import {
  DestroyRef,
  EnvironmentInjector,
  type Type,
  computed,
  createEnvironmentInjector,
  effect,
  runInInjectionContext,
  signal,
  untracked,
} from '@angular/core';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_GATED_SAVE,
  DOJO_NAV,
  createDojoLogger,
  type DojoEventSeverity,
} from '@satish-krishna/dojo-shell-contract';
import {
  ALL_SHOKUNIN_SCOPES,
  PreferencesService as StudioPreferencesService,
  SHOKUNIN_STUDIO_CHILD_ROUTES,
  SkMonacoLoader,
  StudioService,
  provideShokuninStudio,
  provideShokuninStudioIcons,
  type ShokuninScope,
  type StudioToast,
} from '@satish-krishna/shokunin-studio';
import { DesktopSettingsOperations } from '../../operations/desktop-settings.operations';
import { INVOKE } from '../../transport/ipc.transport';
import { createDesktopEngineFetch } from './desktop-engine-fetch';
import { DojoGatedStudioBackend, GATED_SAVE_QUEUED_MARKER } from './dojo-gated-studio-backend';

export type ShokuninScreenId = 'workflows' | 'statecharts' | 'entities' | 'runs';

export interface ShokuninScreenMount {
  readonly component: Type<unknown>;
  readonly environmentInjector: EnvironmentInjector;
}

const SCREEN_BY_PATH: Readonly<Record<string, ShokuninScreenId>> = {
  '/workflows': 'workflows',
  '/statecharts': 'statecharts',
  '/entities': 'entities',
  '/runs': 'runs',
};

const cachedInjectors = new WeakMap<EnvironmentInjector, EnvironmentInjector>();

function mapToastSeverity(level: StudioToast['level']): DojoEventSeverity {
  if (level === 'success') return 'success';
  if (level === 'warning') return 'waiting';
  if (level === 'error') return 'error';
  return 'info';
}

function getOrCreateStudioInjector(parentInjector: EnvironmentInjector): EnvironmentInjector {
  const existing = cachedInjectors.get(parentInjector);
  if (existing) {
    return existing;
  }

  const auth = parentInjector.get(DOJO_AUTH);
  const brand = parentInjector.get(DOJO_BRAND);
  const nav = parentInjector.get(DOJO_NAV);
  const bus = parentInjector.get(DOJO_EVENT_BUS);
  const gatedSave = parentInjector.get(DOJO_GATED_SAVE);
  const settingsOps = parentInjector.get(DesktopSettingsOperations);
  const logger = createDojoLogger(bus, 'workflows');

  const apiOrigin = signal('');
  const createBackend = (engineFetch?: typeof fetch) =>
    new DojoGatedStudioBackend({
      apiOrigin: () => apiOrigin(),
      getAccessToken: async () => (await auth.getAccessToken()) ?? undefined,
      gatedSave,
      gateTerm: () => brand.terms().gate,
      label: brand.product().name,
      fetch: engineFetch,
    });
  const backendSignal = signal<DojoGatedStudioBackend>(createBackend());

  // Resolve active desktop sidecar origin asynchronously when running inside the Tauri wrapper.
  void settingsOps
    .load()
    .then((snap) => {
      const origin = snap.isDesktop
        ? snap.activeSidecarUrl
        : snap.settings.sidecarUrl.trim().replace(/\/+$/, '');
      if (origin && origin !== apiOrigin()) {
        apiOrigin.set(origin);
        // On the desktop, engine calls go through the desktop app so they reach the host as the person at the desktop;
        // a direct fetch from the window would arrive as an agent, which may only read.
        backendSignal.set(
          createBackend(snap.isDesktop ? createDesktopEngineFetch(parentInjector.get(INVOKE)) : undefined),
        );
      }
    })
    .catch(() => {
      // Same-origin fallback remains active.
    });

  const scopesSignal = computed<ReadonlySet<ShokuninScope>>(() => {
    const user = auth.user();
    if (!user) {
      return ALL_SHOKUNIN_SCOPES;
    }
    const matched = user.scopes.filter((s): s is ShokuninScope => ALL_SHOKUNIN_SCOPES.has(s as ShokuninScope));
    return matched.length > 0 ? new Set<ShokuninScope>(matched) : ALL_SHOKUNIN_SCOPES;
  });

  const childInjector = createEnvironmentInjector(
    [
      provideShokuninStudio({
        mode: 'embedded',
        basePath: '',
        backend: backendSignal,
        scopes: scopesSignal,
        host: {
          navigate: (path) => {
            const clean = path.split('?')[0].replace(/\/+$/, '') || '/workflows';
            const targetModule = SCREEN_BY_PATH[clean];
            if (targetModule) {
              void nav.navigate({ target: 'module', moduleId: targetModule });
            } else {
              void nav.navigate({ target: 'module', moduleId: 'workflows', path: clean });
            }
          },
          notify: (toast) => {
            // Suppress Studio's local error toast when DojoGatedStudioBackend intercepted a publish/deprecate
            // and already published the authoritative waiting notification through DOJO_GATED_SAVE.
            if (toast.detail?.includes(GATED_SAVE_QUEUED_MARKER)) {
              return;
            }
            bus.publish({
              type: 'module.notification',
              sourceModule: 'workflows',
              payload: { title: toast.title, detail: toast.detail },
              notification: {
                title: toast.title,
                detail: toast.detail,
                severity: mapToastSeverity(toast.level),
              },
            });
          },
          onEntitySelected: (entityId, entityType) => {
            logger.action(`Selected entity ${entityId}`, { 'entity.id': entityId, 'entity.type': entityType });
          },
          onDefinitionPublished: (id, version, kind) => {
            logger.action(`Published ${kind} ${id}@v${version}`, {
              'definition.id': id,
              'definition.version': version,
              'definition.kind': kind,
            });
          },
          onRunLaunched: (workflowId, instanceId) => {
            logger.action(`Launched run ${instanceId} for ${workflowId}`, {
              'workflow.id': workflowId,
              'run.id': instanceId,
            });
          },
        },
      }),
      provideShokuninStudioIcons(),
      SkMonacoLoader,
      StudioPreferencesService,
      StudioService,
    ],
    parentInjector,
  );

  // Sync Dojo's active light/dark brand theme into Studio's PreferencesService (so Monaco toggles vs / vs-dark)
  // and refresh Studio discovery whenever an approved workflow definition or Gate decision arrives over SSE.
  runInInjectionContext(childInjector, () => {
    const studioPrefs = childInjector.get(StudioPreferencesService);
    const destroyRef = childInjector.get(DestroyRef);

    effect(() => {
      const theme = brand.theme();
      untracked(() => studioPrefs.setTheme(theme));
    });

    bus.on(
      'workflows.definition.updated',
      () => {
        void childInjector.get(StudioService).refreshDiscovery();
      },
      destroyRef,
    );

    bus.on(
      'gate.decision.recorded',
      () => {
        void childInjector.get(StudioService).refreshDiscovery();
      },
      destroyRef,
    );

    // The Gate applies an approved definition after the decision; refresh again once it reports the change applied.
    bus.on(
      'gate.effect.applied',
      () => {
        void childInjector.get(StudioService).refreshDiscovery();
      },
      destroyRef,
    );
  });

  cachedInjectors.set(parentInjector, childInjector);
  parentInjector.get(DestroyRef).onDestroy(() => {
    cachedInjectors.delete(parentInjector);
    childInjector.destroy();
  });
  return childInjector;
}

const STUDIO_STYLESHEET_ID = 'dojo-shokunin-studio-css';

function ensureStudioStylesheet(): void {
  const doc = globalThis.document;
  if (!doc?.head || doc.getElementById(STUDIO_STYLESHEET_ID)) {
    return;
  }
  const link = doc.createElement('link');
  link.id = STUDIO_STYLESHEET_ID;
  link.rel = 'stylesheet';
  link.href = 'shokunin-studio.css';
  doc.head.appendChild(link);
}

function ensureMonacoEnvironment(): void {
  const g = globalThis as {
    MonacoEnvironment?: { getWorker?: (moduleId: string, label: string) => Worker };
  };
  if (g.MonacoEnvironment || typeof Worker === 'undefined') {
    return;
  }
  g.MonacoEnvironment = {
    getWorker: (_moduleId: string, label: string) => {
      if (label === 'json') {
        return new Worker(new URL('./monaco-json.worker', import.meta.url), { type: 'module' });
      }
      return new Worker(new URL('./monaco-editor.worker', import.meta.url), { type: 'module' });
    },
  };
}

/**
 * Lazily resolves one of the four Shokunin Studio child screens from `SHOKUNIN_STUDIO_CHILD_ROUTES`
 * paired with Dojo's shared lazy Shokunin `EnvironmentInjector`.
 */
export async function mountShokuninScreen(
  screenId: ShokuninScreenId,
  parentInjector: EnvironmentInjector,
): Promise<ShokuninScreenMount> {
  ensureStudioStylesheet();
  ensureMonacoEnvironment();
  const route = SHOKUNIN_STUDIO_CHILD_ROUTES.find((r) => r.path === screenId);
  if (!route?.loadComponent) {
    throw new Error(`Workflow engine screen '${screenId}' was not found in SHOKUNIN_STUDIO_CHILD_ROUTES.`);
  }

  const component = (await route.loadComponent()) as Type<unknown>;
  const environmentInjector = getOrCreateStudioInjector(parentInjector);
  return { component, environmentInjector };
}
