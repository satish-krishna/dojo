import {
  DestroyRef,
  InjectionToken,
  type EnvironmentProviders,
  computed,
  makeEnvironmentProviders,
  signal,
} from '@angular/core';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_EVENT_TOPICS,
  DOJO_GATED_SAVE,
  DOJO_MESSAGE_CATEGORIES,
  DOJO_NAV,
  DOJO_STATUS_MESSAGES,
  type DojoAuthPort,
  type DojoBrandModuleMeta,
  type DojoBrandPort,
  type DojoBrandTerms,
  type DojoBreadcrumb,
  type DojoBusEvent,
  type DojoCommandAction,
  type DojoEventBusPort,
  type DojoGateProposal,
  type DojoGateSubmissionResult,
  type DojoGatedSavePort,
  type DojoLogRecord,
  type DojoMessageCategory,
  type DojoNavIntent,
  type DojoNavPort,
  type DojoStatusMessagesPort,
  type DojoThemeMode,
  type DojoUser,
} from '@satish-krishna/dojo-shell-contract';

export interface HarnessBrandPreset {
  readonly product: { readonly name: string; readonly shortName: string; readonly tagline: string };
  readonly terms: DojoBrandTerms;
  readonly defaultTheme: DojoThemeMode;
  readonly modules: Record<string, DojoBrandModuleMeta>;
}

export const HARNESS_BRAND_PRESETS: Record<'engineering' | 'support', HarnessBrandPreset> = {
  engineering: {
    product: { name: 'Engineering Fixture', shortName: 'Eng', tagline: 'Sample engineering fixture for module tests.' },
    terms: { gate: 'Gate', run: 'Run', approver: 'Approver', flavor: 'Engineering' },
    defaultTheme: 'dark',
    modules: {
      home: { id: 'home', label: 'Home', description: 'Overview', icon: 'seal:道', path: '/' },
      gate: { id: 'gate', label: 'Gate', description: 'Pending decisions', icon: 'seal:関', path: '/gate' },
      runs: { id: 'runs', label: 'Runs', description: 'Agent runs', icon: 'seal:型', path: '/runs' },
      code: { id: 'code', label: 'Code', description: 'Code explorer', icon: 'seal:見', path: '/code' },
    },
  },
  support: {
    product: { name: 'Support Fixture Desk', shortName: 'Desk', tagline: 'Sample domain fixture for module tests.' },
    terms: { gate: 'Review', run: 'Job', approver: 'Reviewer', flavor: 'Support' },
    defaultTheme: 'light',
    modules: {
      home: { id: 'home', label: 'Overview', description: 'Overview', icon: 'icon:house', path: '/' },
      requests: { id: 'requests', label: 'Requests', description: 'Drafted replies', icon: 'icon:inbox', path: '/requests' },
      gate: { id: 'gate', label: 'Reviews', description: 'Pending reviews', icon: 'icon:shield-check', path: '/gate' },
      runs: { id: 'runs', label: 'Jobs', description: 'Assistant jobs', icon: 'icon:play', path: '/runs' },
    },
  },
};

export interface ModuleHarnessOptions {
  readonly brand?: 'engineering' | 'support' | HarnessBrandPreset;
  readonly theme?: DojoThemeMode;
  readonly user?: DojoUser | null;
}

export interface ModuleHarnessController {
  readonly publishedEvents: () => readonly DojoBusEvent[];
  readonly logs: () => readonly DojoBusEvent<DojoLogRecord>[];
  readonly submittedProposals: () => readonly DojoGateProposal[];
  readonly navigations: () => readonly DojoNavIntent[];
  readonly breadcrumbs: () => readonly DojoBreadcrumb[];
  readonly commandBar: () => readonly DojoCommandAction[];
  setBrand(preset: 'engineering' | 'support' | HarnessBrandPreset): void;
  setTheme(mode: DojoThemeMode): void;
  setUser(user: DojoUser | null): void;
}

export const MODULE_HARNESS = new InjectionToken<ModuleHarnessController>('MODULE_HARNESS');

/**
 * Provides all five `@satish-krishna/dojo-shell-contract` tokens backed by inspectable in-memory fakes so external module authors can
 * develop, verify dual-brand white-labelling, and unit-test their modules without booting the full Dojo stack.
 */
export function provideModuleHarness(options: ModuleHarnessOptions = {}): EnvironmentProviders {
  const resolvePreset = (input: 'engineering' | 'support' | HarnessBrandPreset): HarnessBrandPreset =>
    typeof input === 'string' ? HARNESS_BRAND_PRESETS[input] : input;

  const initialPreset = resolvePreset(options.brand ?? 'engineering');
  const activeBrand = signal<HarnessBrandPreset>(initialPreset);
  const activeTheme = signal<DojoThemeMode>(options.theme ?? initialPreset.defaultTheme);
  const activeUser = signal<DojoUser | null>(
    options.user !== undefined
      ? options.user
      : { subject: 'fixture-user', displayName: 'Fixture Reviewer', email: 'reviewer@example.test', scopes: ['*'] },
  );

  const crumbs = signal<readonly DojoBreadcrumb[]>([]);
  const commands = signal<readonly DojoCommandAction[]>([]);
  const navLog: DojoNavIntent[] = [];
  const eventLog: DojoBusEvent[] = [];
  const gateLog: DojoGateProposal[] = [];
  const listeners = new Set<{ pattern: string; handler: (event: DojoBusEvent<unknown>) => void }>();
  let seq = 0;

  const authPort: DojoAuthPort = {
    user: activeUser.asReadonly(),
    isAuthenticated: computed(() => activeUser() !== null),
    hasScope: (scope: string) => {
      const scopes = activeUser()?.scopes ?? [];
      return scopes.includes('*') || scopes.includes(scope);
    },
    getAccessToken: () => Promise.resolve(null),
  };

  const brandPort: DojoBrandPort = {
    product: computed(() => activeBrand().product),
    theme: activeTheme.asReadonly(),
    terms: computed(() => activeBrand().terms),
    moduleMeta: (moduleId: string) => computed(() => activeBrand().modules[moduleId] ?? null),
  };

  const navPort: DojoNavPort = {
    setBreadcrumbs: (items) => crumbs.set([...items]),
    setCommandBar: (actions) => commands.set([...actions]),
    navigate: (intent) => {
      navLog.push(intent);
      return Promise.resolve(true);
    },
  };

  const eventBusPort: DojoEventBusPort = {
    publish<T>(event: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>): void {
      const envelope: DojoBusEvent<T> = {
        ...event,
        id: `harness-evt-${++seq}`,
        timestamp: new Date().toISOString(),
      };
      eventLog.push(envelope);
      for (const sub of [...listeners]) {
        const match =
          sub.pattern === '*' ||
          (sub.pattern.endsWith('.*') ? envelope.type.startsWith(sub.pattern.slice(0, -1)) : sub.pattern === envelope.type);
        if (match) sub.handler(envelope as DojoBusEvent<unknown>);
      }
    },
    on<T = unknown>(typePattern: string, handler: (event: DojoBusEvent<T>) => void, destroyRef: DestroyRef): void {
      const sub = { pattern: typePattern, handler: handler as (event: DojoBusEvent<unknown>) => void };
      listeners.add(sub);
      destroyRef.onDestroy(() => listeners.delete(sub));
    },
  };

  const gatedSavePort: DojoGatedSavePort = {
    submit(proposal: DojoGateProposal): Promise<DojoGateSubmissionResult> {
      gateLog.push(proposal);
      const gateItemId = `harness-gate-${gateLog.length}`;
      const result: DojoGateSubmissionResult = {
        gateItemId,
        status: 'awaiting_approval',
        submittedAt: new Date().toISOString(),
      };
      eventBusPort.publish({
        type: DOJO_EVENT_TOPICS.gateSubmissionCreated,
        sourceModule: proposal.moduleId,
        payload: { gateItemId, status: result.status },
        notification: {
          title: proposal.title,
          detail: `Submitted for ${activeBrand().terms.gate} (${gateItemId}).`,
          severity: 'waiting',
          actionIntent: { target: 'gate-item', id: gateItemId },
        },
      });
      return Promise.resolve(result);
    },
  };

  const messageStore = signal<Record<string, readonly string[]>>({
    [DOJO_MESSAGE_CATEGORIES.waiting]: ['Compiling patience.ts — 0 errors, 14 warnings about premature excitement.'],
  });
  const normalizeList = (items: readonly string[]): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const trimmed = raw.trim();
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
      }
    }
    return out;
  };
  const statusMessagesPort: DojoStatusMessagesPort = {
    register(category: DojoMessageCategory, messages: readonly string[]): void {
      const key = category.trim();
      if (!key) return;
      messageStore.update((current) => ({
        ...current,
        [key]: normalizeList([...(current[key] ?? []), ...messages]),
      }));
    },
    replace(category: DojoMessageCategory, messages: readonly string[]): void {
      const key = category.trim();
      if (!key) return;
      messageStore.update((current) => ({
        ...current,
        [key]: normalizeList(messages),
      }));
    },
    messages(category: DojoMessageCategory = DOJO_MESSAGE_CATEGORIES.waiting) {
      const key = category.trim() || DOJO_MESSAGE_CATEGORIES.waiting;
      return computed(() => {
        const store = messageStore();
        const exact = store[key];
        if (exact && exact.length > 0) return exact;
        return store[DOJO_MESSAGE_CATEGORIES.waiting] ?? [];
      });
    },
    categories: computed(() => Object.keys(messageStore())),
  };

  const controller: ModuleHarnessController = {
    publishedEvents: () => [...eventLog],
    logs: () =>
      eventLog.filter((event): event is DojoBusEvent<DojoLogRecord> => event.type === DOJO_EVENT_TOPICS.logRecord),
    submittedProposals: () => [...gateLog],
    navigations: () => [...navLog],
    breadcrumbs: () => crumbs(),
    commandBar: () => commands(),
    setBrand: (preset) => activeBrand.set(resolvePreset(preset)),
    setTheme: (mode) => activeTheme.set(mode),
    setUser: (user) => activeUser.set(user),
  };

  return makeEnvironmentProviders([
    { provide: DOJO_AUTH, useValue: authPort },
    { provide: DOJO_BRAND, useValue: brandPort },
    { provide: DOJO_NAV, useValue: navPort },
    { provide: DOJO_EVENT_BUS, useValue: eventBusPort },
    { provide: DOJO_GATED_SAVE, useValue: gatedSavePort },
    { provide: DOJO_STATUS_MESSAGES, useValue: statusMessagesPort },
    { provide: MODULE_HARNESS, useValue: controller },
  ]);
}
