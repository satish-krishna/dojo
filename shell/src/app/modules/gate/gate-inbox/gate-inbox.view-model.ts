import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import { form, submit, validateStandardSchema } from '@angular/forms/signals';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_NAV,
  createDojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import { GateInboxOperations } from '../gate-inbox.operations';
import {
  type GateAuditEntry,
  type GateDecision,
  type GateDecisionFormModel,
  type GateItem,
  type GateItemStatus,
  gateDecisionSchema,
  previewDiffLines as toDiffLines,
  previewMarkdown as toMarkdown,
  previewPairs as toPairs,
} from '../gate.models';

export type GateInboxFilter = 'waiting' | 'decided' | 'all';

/** One labelled fact about the selected proposal; `code` marks identifiers shown in monospace. */
export interface GateFact {
  readonly label: string;
  readonly value: string;
  readonly code?: boolean;
}

/** One piece of evidence as the screen shows it; `href` is set only for an http or https link. */
export interface GateEvidenceView {
  readonly kind: string;
  readonly label: string;
  readonly href: string | null;
  readonly hash: string | null;
  readonly summary: string | null;
}

/** One evidence kind the Gate policy asks for, and whether the current revision carries it. */
export interface GateRequirementView {
  readonly kind: string;
  readonly present: boolean;
}

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

type BadgeVariant = 'warning' | 'success' | 'destructive' | 'secondary';

/** How an item's status reads and looks. The word for the gate itself comes from the brand, not from here. */
const STATUS_VIEW: Record<GateItemStatus, { label: string; variant: BadgeVariant }> = {
  pending_checks: { label: 'Checks running', variant: 'secondary' },
  awaiting_approval: { label: 'Waiting', variant: 'warning' },
  applying: { label: 'Applying', variant: 'secondary' },
  applied: { label: 'Applied', variant: 'success' },
  effect_failed: { label: 'Change failed', variant: 'destructive' },
  declined: { label: 'Sent back', variant: 'destructive' },
  rejected: { label: 'Rejected', variant: 'destructive' },
  withdrawn: { label: 'Withdrawn', variant: 'secondary' },
  approved: { label: 'Approved', variant: 'success' },
};

const AUDIT_LABELS: Record<string, string> = {
  submitted: 'Submitted',
  approved: 'Approved',
  declined: 'Sent back',
  rejected: 'Rejected',
  reopened: 'Reopened',
  revised: 'New revision',
  withdrawn: 'Withdrawn',
  effect_retry: 'Change retried',
  effect_executed: 'Change applied',
  effect_failed: 'Change failed to apply',
};

/**
 * Component-scoped ViewModel for the Gate inbox: the list of proposals, the one the route names, its preview, evidence,
 * revisions and audit trail, and the decision form (approve, send back, reject, reopen, retry a failed change). Each
 * decision names the revision the person is looking at, so the host refuses it if the proposal changed meanwhile. It
 * reads only the shell contract tokens and `GateInboxOperations`, and it refreshes whenever a `gate.*` event arrives
 * on the bus, which is how the host's SSE relay reaches this screen. The host stays the authority on who may decide;
 * `canDecide` only hides buttons the host would refuse.
 */
@Injectable()
export class GateInboxViewModel {
  private readonly ops = inject(GateInboxOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly auth = inject(DOJO_AUTH);
  private readonly nav = inject(DOJO_NAV);
  private readonly bus = inject(DOJO_EVENT_BUS);
  private readonly destroyRef = inject(DestroyRef);
  private readonly logger = createDojoLogger(this.bus, 'gate');
  private readonly routeItemId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('itemId'))),
    { initialValue: null },
  );

  readonly loading = signal(true);
  readonly isLiveHost = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly decisionError = signal<string | null>(null);
  readonly deciding = signal(false);
  readonly filter = signal<GateInboxFilter>('waiting');
  private readonly items = signal<readonly GateItem[]>([]);
  private readonly fetched = signal<GateItem | null>(null);

  private readonly decisionModel = signal<GateDecisionFormModel>({
    decision: 'approve',
    comment: '',
  });
  readonly decisionForm = form(this.decisionModel, (path) =>
    validateStandardSchema(path, gateDecisionSchema),
  );

  private readonly moduleMeta = this.brand.moduleMeta('gate');
  readonly moduleLabel = computed(() => this.moduleMeta()?.label ?? this.brand.terms().gate);
  readonly approverTerm = computed(() => this.brand.terms().approver);

  readonly waitingCount = computed(
    () => this.items().filter((item) => !isDecided(item.status)).length,
  );
  readonly totalCount = computed(() => this.items().length);
  readonly filters = computed<readonly { id: GateInboxFilter; label: string }[]>(() => [
    { id: 'waiting', label: `Waiting (${this.waitingCount()})` },
    { id: 'decided', label: `Decided (${this.totalCount() - this.waitingCount()})` },
    { id: 'all', label: `All (${this.totalCount()})` },
  ]);

  readonly visibleItems = computed(() => {
    const filter = this.filter();
    return this.items().filter((item) =>
      filter === 'all'
        ? true
        : filter === 'waiting'
          ? !isDecided(item.status)
          : isDecided(item.status),
    );
  });

  readonly selected = computed<GateItem | null>(() => {
    const id = this.routeItemId();
    if (!id) return null;
    return (
      this.items().find((item) => item.gateItemId === id) ??
      (this.fetched()?.gateItemId === id ? this.fetched() : null)
    );
  });

  readonly selectedId = computed(() => this.routeItemId());
  readonly missingSelection = computed(
    () => !this.loading() && this.routeItemId() !== null && this.selected() === null,
  );

  readonly facts = computed<readonly GateFact[]>(() => {
    const item = this.selected();
    if (!item) return [];
    const { proposal } = item;
    const facts: GateFact[] = [
      {
        label: 'Change',
        value: `${proposal.action} ${proposal.resourceType} ${proposal.resourceId}`,
      },
      { label: 'From module', value: proposal.moduleId },
      { label: 'Sent by', value: item.submittedByName },
      { label: 'Sent', value: this.when(item.submittedAt) },
      { label: 'Draft', value: proposal.draftRef, code: true },
      { label: 'Item', value: item.gateItemId, code: true },
    ];
    if (item.decidedByName && item.decidedAt) {
      facts.push({
        label: 'Decided by',
        value: `${item.decidedByName}, ${this.when(item.decidedAt)}`,
      });
    }
    if (proposal.contextRefs?.length)
      facts.push({ label: 'Context', value: proposal.contextRefs.join(', ') });
    if (item.revisions && item.revisions.length > 1) {
      facts.push({
        label: 'Revision',
        value: `${item.revision ?? item.revisions.length} of ${item.revisions.length}`,
      });
    }
    if (proposal.parentId)
      facts.push({ label: 'Belongs to', value: proposal.parentId, code: true });
    if (item.effectTarget) {
      facts.push({
        label: 'Change sent to',
        value: item.effectAt
          ? `${item.effectTarget}, ${this.when(item.effectAt)}`
          : item.effectTarget,
      });
    }
    return facts;
  });

  readonly evidence = computed<readonly GateEvidenceView[]>(() =>
    (this.selected()?.proposal.evidence ?? []).map((item) => ({
      kind: item.kind,
      label: item.label,
      href: item.uri && /^https?:\/\//i.test(item.uri) ? item.uri : null,
      hash: item.hash,
      summary: item.summary,
    })),
  );

  readonly requirements = computed<readonly GateRequirementView[]>(() => {
    const item = this.selected();
    const missing = new Set(item?.missingEvidence ?? []);
    return (item?.requiredEvidence ?? []).map((kind) => ({ kind, present: !missing.has(kind) }));
  });

  readonly missingEvidence = computed(() => this.selected()?.missingEvidence ?? []);

  readonly revisions = computed(() => {
    const revisions = this.selected()?.revisions ?? [];
    return revisions.length > 1 ? [...revisions].reverse() : [];
  });

  readonly previewMarkdown = computed(() => {
    const item = this.selected();
    return item?.proposal.preview.format === 'markdown' ? toMarkdown(item.proposal.preview) : null;
  });
  readonly previewDiff = computed(() => {
    const item = this.selected();
    return item?.proposal.preview.format === 'diff' ? toDiffLines(item.proposal.preview) : null;
  });
  readonly previewPairs = computed(() => {
    const item = this.selected();
    return item?.proposal.preview.format === 'key-value' ? toPairs(item.proposal.preview) : null;
  });

  readonly signedIn = computed(() => this.auth.user() !== null);
  private readonly mayAct = computed(
    () => !this.deciding() && (this.isLiveHost() ? this.signedIn() : true),
  );
  readonly canDecide = computed(
    () => this.selected()?.status === 'awaiting_approval' && this.mayAct(),
  );
  readonly canApprove = computed(() => this.canDecide() && this.missingEvidence().length === 0);
  readonly canReopen = computed(() => {
    const status = this.selected()?.status;
    return (status === 'declined' || status === 'rejected') && this.mayAct();
  });
  readonly canRetry = computed(() => this.selected()?.status === 'effect_failed' && this.mayAct());

  constructor() {
    this.bus.on('gate.*', () => void this.refresh(), this.destroyRef);

    effect(() => {
      const item = this.selected();
      this.nav.setBreadcrumbs(item ? [{ label: item.proposal.title }] : []);
    });

    effect(() => {
      this.routeItemId();
      this.decisionModel.set({ decision: 'approve', comment: '' });
      this.decisionError.set(null);
    });

    effect(() => {
      const id = this.routeItemId();
      if (id && !this.loading() && !this.items().some((item) => item.gateItemId === id)) {
        void this.fetch(id);
      }
    });

    this.nav.setCommandBar([
      { id: 'gate-refresh', label: 'Refresh', execute: () => void this.refresh() },
    ]);
    void this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      const { data, isLiveHost } = await this.ops.list();
      this.items.set(data);
      this.isLiveHost.set(isLiveHost);
      this.loadError.set(null);
    } catch (error) {
      this.loadError.set(messageOf(error));
    } finally {
      this.loading.set(false);
    }
  }

  setFilter(filter: GateInboxFilter): void {
    this.filter.set(filter);
  }

  open(gateItemId: string): void {
    void this.nav.navigate({ target: 'gate-item', id: gateItemId });
  }

  close(): void {
    void this.nav.navigate({ target: 'gate-item' });
  }

  approve(): Promise<void> {
    return this.decide('approve');
  }

  decline(): Promise<void> {
    return this.decide('decline');
  }

  reject(): Promise<void> {
    return this.decide('reject');
  }

  reopen(): Promise<void> {
    return this.decide('reopen');
  }

  async retryEffect(): Promise<void> {
    const item = this.selected();
    if (!item) return;
    this.decisionError.set(null);
    this.deciding.set(true);
    try {
      const updated = await this.logger.track(
        `Retry the change for "${item.proposal.title}"`,
        () => this.ops.retryEffect(item.gateItemId),
        { 'gate.item_id': item.gateItemId },
      );
      this.replace(updated);
    } catch (error) {
      this.decisionError.set(messageOf(error));
    } finally {
      this.deciding.set(false);
    }
  }

  statusLabel(status: GateItemStatus): string {
    return STATUS_VIEW[status].label;
  }

  statusVariant(status: GateItemStatus): BadgeVariant {
    return STATUS_VIEW[status].variant;
  }

  when(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : TIME_FORMAT.format(date);
  }

  auditLabel(entry: GateAuditEntry): string {
    return AUDIT_LABELS[entry.event] ?? entry.event;
  }

  private async decide(decision: GateDecision): Promise<void> {
    const item = this.selected();
    if (!item) return;
    this.decisionModel.update((model) => ({ ...model, decision }));
    this.decisionError.set(null);
    await submit(this.decisionForm, async () => {
      this.deciding.set(true);
      try {
        const comment = this.decisionModel().comment.trim();
        const user = this.auth.user();
        const updated = await this.logger.track(
          `${DECISION_VERBS[decision]} "${item.proposal.title}"`,
          () =>
            this.ops.decide(
              {
                gateItemId: item.gateItemId,
                decision,
                comment: comment || null,
                revision: item.revision ?? null,
              },
              {
                subject: user?.subject ?? 'sample-user',
                name: user?.displayName ?? 'You (sample)',
              },
            ),
          { 'gate.item_id': item.gateItemId, 'gate.decision': decision },
        );
        this.replace(updated);
        this.decisionModel.set({ decision: 'approve', comment: '' });
      } catch (error) {
        this.decisionError.set(messageOf(error));
      } finally {
        this.deciding.set(false);
      }
    });
  }

  private replace(updated: GateItem): void {
    this.items.update((items) =>
      items.map((row) => (row.gateItemId === updated.gateItemId ? updated : row)),
    );
    if (this.fetched()?.gateItemId === updated.gateItemId) this.fetched.set(updated);
  }

  private async fetch(gateItemId: string): Promise<void> {
    try {
      this.fetched.set(await this.ops.get(gateItemId));
    } catch {
      this.fetched.set(null);
    }
  }
}

const DECISION_VERBS: Record<GateDecision, string> = {
  approve: 'Approve',
  decline: 'Send back',
  reject: 'Reject',
  reopen: 'Reopen',
};

/** Whether an item no longer needs the person: anything but waiting for a decision or for a failed change to be retried. */
function isDecided(status: GateItemStatus): boolean {
  return (
    status !== 'pending_checks' && status !== 'awaiting_approval' && status !== 'effect_failed'
  );
}

function messageOf(error: unknown): string {
  if (
    typeof error === 'object' &&
    error !== null &&
    'status' in error &&
    (error as { status?: number }).status === 403
  ) {
    return 'Only a signed-in person can record this decision. Sign in and try again.';
  }
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
