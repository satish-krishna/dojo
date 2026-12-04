import type { DestroyRef, Signal } from '@angular/core';

/** Authenticated user identity surfaced to modules for UX gating (never authoritative for server-side approvals). */
export interface DojoUser {
  readonly subject: string;
  readonly displayName: string;
  readonly email: string;
  readonly scopes: readonly string[];
}

/** 1. Auth port: identity, scopes, and optional access token retrieval. */
export interface DojoAuthPort {
  readonly user: Signal<DojoUser | null>;
  readonly isAuthenticated: Signal<boolean>;
  hasScope(scope: string): boolean;
  /** Returns a fresh access token when client-token mode is enabled, or null in pure BFF cookie mode. */
  getAccessToken(): Promise<string | null>;
}

/** One segment of a module's breadcrumb trail below the shell's Home > Module root. */
export interface DojoBreadcrumb {
  readonly label: string;
  readonly commands?: readonly string[];
}

/** One page-level action projected into the module frame's command bar. */
export interface DojoCommandAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: string;
  readonly primary?: boolean;
  readonly disabled?: Signal<boolean>;
  readonly execute: () => void;
}

/** Typed cross-module navigation intent so modules never hardcode another module's URLs. */
export interface DojoNavIntent {
  readonly target: 'home' | 'gate-item' | 'run' | 'catalog-agent' | 'module';
  readonly id?: string;
  readonly moduleId?: string;
  readonly path?: string;
}

/** 2. Navigation port: breadcrumbs, page command bar, and cross-module intent navigation. */
export interface DojoNavPort {
  setBreadcrumbs(items: readonly DojoBreadcrumb[]): void;
  setCommandBar(actions: readonly DojoCommandAction[]): void;
  navigate(intent: DojoNavIntent): Promise<boolean>;
}

export type DojoThemeMode = 'light' | 'dark';

export interface DojoBrandModuleMeta {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: string;
  readonly path: string;
}

export interface DojoBrandTerms {
  readonly gate: string;
  readonly run: string;
  readonly approver: string;
  readonly flavor: string;
}

/** 3. Brand and theme port: read-only reactive view of the active brand bundle and theme mode. */
export interface DojoBrandPort {
  readonly product: Signal<{ readonly name: string; readonly shortName: string; readonly tagline: string }>;
  readonly theme: Signal<DojoThemeMode>;
  readonly terms: Signal<DojoBrandTerms>;
  moduleMeta(moduleId: string): Signal<DojoBrandModuleMeta | null>;
}

export type DojoEventSeverity = 'info' | 'success' | 'waiting' | 'error';

export interface DojoNotification {
  readonly title: string;
  readonly detail?: string;
  readonly severity: DojoEventSeverity;
  readonly actionIntent?: DojoNavIntent;
}

/** Envelope for events flowing through the in-app event bus. */
export interface DojoBusEvent<T = unknown> {
  readonly id: string;
  readonly type: string;
  readonly sourceModule: string;
  readonly timestamp: string;
  readonly correlationId?: string;
  readonly payload: T;
  readonly notification?: DojoNotification;
}

/** Standard shell and workflow topics published on `DOJO_EVENT_BUS`. */
export const DOJO_EVENT_TOPICS = {
  gateSubmissionCreated: 'gate.submission.created',
  gateChecksUpdated: 'gate.checks.updated',
  gateDecisionRecorded: 'gate.decision.recorded',
  runStatusChanged: 'run.status.changed',
  moduleNotification: 'module.notification',
  logRecord: 'log.record',
} as const;

/** 4. In-app event bus port: scoped reactive UI coordination and notifications flyout feed. */
export interface DojoEventBusPort {
  publish<T>(event: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>): void;
  /** Subscribes to an exact topic or prefix wildcard (for example `gate.*` or `*`) and cleans up with `destroyRef`. */
  on<T = unknown>(
    typePattern: string,
    handler: (event: DojoBusEvent<T>) => void,
    destroyRef: DestroyRef,
  ): void;
}

export type DojoGateAction = 'create' | 'update' | 'delete' | 'publish' | 'send';

export interface DojoGatePreview {
  readonly format: 'diff' | 'markdown' | 'key-value';
  readonly content: unknown;
}

export interface DojoGateProposal {
  readonly moduleId: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly action: DojoGateAction;
  readonly title: string;
  readonly summary: string;
  readonly draftRef: string;
  readonly draftHash: string;
  readonly preview: DojoGatePreview;
  readonly contextRefs?: readonly string[];
  readonly workflowId?: string;
  readonly idempotencyKey: string;
}

export type DojoGateSubmissionStatus = 'pending_checks' | 'awaiting_approval' | 'rejected';

export interface DojoGateSubmissionResult {
  readonly gateItemId: string;
  readonly status: DojoGateSubmissionStatus;
  readonly submittedAt: string;
}

/** 5. Gated-save port: routes every mutating save into the Gate before any external side effect occurs. */
export interface DojoGatedSavePort {
  submit(proposal: DojoGateProposal): Promise<DojoGateSubmissionResult>;
}
