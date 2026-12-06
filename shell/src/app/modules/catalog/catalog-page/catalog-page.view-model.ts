import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { form, submit, validateStandardSchema } from '@angular/forms/signals';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { map } from 'rxjs';
import {
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_NAV,
  createDojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import type { GateItem, GateItemStatus } from '../../gate/gate.models';
import { CatalogOperations } from '../catalog.operations';
import {
  type CatalogAction,
  type CatalogEntry,
  type CatalogEntryView,
  type CatalogStatus,
  displayedEntry,
} from '../catalog.models';
import {
  type CatalogProposalFormModel,
  catalogProposalSchema,
  entryTemplate,
  parseEntry,
  parseEvidence,
  toEntryJson,
} from '../catalog-proposal';

/** One change the person can propose for the open agent, with the button's label. */
export interface CatalogProposalOption {
  readonly action: CatalogAction;
  readonly label: string;
}

export type CatalogFilter = 'all' | 'admitted' | 'waiting' | 'retired';

type BadgeVariant = 'warning' | 'success' | 'destructive' | 'secondary' | 'outline';

/** One row of the agent list, shaped for the table. */
export interface CatalogRow {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly madeOf: string;
  readonly owner: string;
  readonly status: CatalogStatus;
}

/** One labelled fact about the open agent; `code` marks identifiers shown in monospace. */
export interface CatalogFact {
  readonly label: string;
  readonly value: string;
  readonly code?: boolean;
}

/** Where a pulled change came from: the upstream file's link and sha256 at the pinned revision. */
export interface CatalogHistoryPull {
  readonly uri: string | null;
  readonly hash: string;
  readonly revision: string;
}

/**
 * One row of an agent's history, shaped for the timeline: a Gate item filed under the agent (`gateItemId` set), or a
 * change pulled from the trusted upstream (`pull` set), which has no Gate item.
 */
export interface CatalogHistoryRow {
  readonly key: string;
  readonly gateItemId: string | null;
  readonly pull: CatalogHistoryPull | null;
  readonly title: string;
  readonly badge: string;
  readonly badgeVariant: BadgeVariant;
  readonly sentBy: string;
  readonly sentAt: string;
  readonly decided: string | null;
  readonly comment: string | null;
}

const PULL_TITLES: Record<CatalogAction, string> = {
  admit: 'Admitted from the upstream',
  update: 'Updated from the upstream',
  retire: 'Retired by the upstream',
};

const TIME_FORMAT = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const STATUS_VIEW: Record<CatalogStatus, { label: string; variant: BadgeVariant }> = {
  unlisted: { label: 'Not listed', variant: 'secondary' },
  proposed: { label: 'Proposed', variant: 'warning' },
  admitted: { label: 'Admitted', variant: 'success' },
  change_pending: { label: 'Change waiting', variant: 'warning' },
  retired: { label: 'Retired', variant: 'outline' },
};

const GATE_STATUS_VIEW: Record<GateItemStatus, { label: string; variant: BadgeVariant }> = {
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

function pendingHeadline(action: CatalogAction, version: string | null): string {
  switch (action) {
    case 'admit':
      return version ? `Admit version ${version} to the catalog.` : 'Admit to the catalog.';
    case 'update':
      return version ? `Update to version ${version}.` : 'Update.';
    case 'retire':
      return 'Retire from the catalog.';
  }
}

/**
 * Component-scoped ViewModel for the agent catalog: the list of agents with a status filter, the agent the route names
 * (what it is made of: skills and MCP servers with each server's tool allowlist and the environment variables it
 * needs), the change it waits on, and its history: every Gate item filed under the agent, and every change pulled from
 * the catalog's upstream with the file it came from. It reads only the shell contract tokens and `CatalogOperations`,
 * and refreshes on `catalog.*` and `gate.*` events, so an approval in the Gate inbox shows here at once. Changes made
 * here are proposals, which go through the Gate.
 */
@Injectable()
export class CatalogPageViewModel {
  private readonly ops = inject(CatalogOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly nav = inject(DOJO_NAV);
  private readonly bus = inject(DOJO_EVENT_BUS);
  private readonly destroyRef = inject(DestroyRef);
  private readonly logger = createDojoLogger(this.bus, 'catalog');
  private readonly routeItemId = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((params) => params.get('itemId'))),
    { initialValue: null },
  );

  readonly loading = signal(true);
  readonly isLiveHost = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly unavailableReason = signal<string | null>(null);
  readonly filter = signal<CatalogFilter>('all');
  private readonly entries = signal<readonly CatalogEntryView[]>([]);
  private readonly fetched = signal<CatalogEntryView | null>(null);
  private readonly historyItems = signal<readonly GateItem[]>([]);
  readonly historyLoading = signal(false);
  readonly historyError = signal<string | null>(null);

  /** The change being composed, or null. On the list it is always a new agent's admission. */
  readonly composing = signal<CatalogAction | null>(null);
  readonly proposing = signal(false);
  readonly proposalError = signal<string | null>(null);
  private readonly sent = signal<string | null>(null);
  private readonly proposalModel = signal<CatalogProposalFormModel>(emptyProposal('admit'));
  readonly proposalForm = form(this.proposalModel, (path) =>
    validateStandardSchema(path, catalogProposalSchema),
  );

  private readonly moduleMeta = this.brand.moduleMeta('catalog');
  readonly moduleLabel = computed(() => this.moduleMeta()?.label ?? 'catalog');
  private readonly gateMeta = this.brand.moduleMeta('gate');
  readonly gateLabel = computed(() => this.gateMeta()?.label ?? this.brand.terms().gate);

  readonly filters = computed<readonly { id: CatalogFilter; label: string }[]>(() => {
    const entries = this.entries();
    const count = (filter: CatalogFilter) =>
      entries.filter((e) => matches(e.status, filter)).length;
    return [
      { id: 'all', label: `All (${entries.length})` },
      { id: 'admitted', label: `Admitted (${count('admitted')})` },
      { id: 'waiting', label: `Waiting (${count('waiting')})` },
      { id: 'retired', label: `Retired (${count('retired')})` },
    ];
  });

  readonly rows = computed<readonly CatalogRow[]>(() =>
    this.entries()
      .filter((view) => matches(view.status, this.filter()))
      .map((view) => {
        const entry = displayedEntry(view);
        return {
          id: view.id,
          name: entry?.name ?? view.id,
          version: entry?.version ?? '',
          madeOf: entry ? madeOf(entry) : '',
          owner: entry?.owner.name ?? '',
          status: view.status,
        };
      }),
  );

  readonly selectedId = computed(() => this.routeItemId());

  readonly selected = computed<CatalogEntryView | null>(() => {
    const id = this.routeItemId();
    if (!id) return null;
    return (
      this.entries().find((view) => view.id === id) ??
      (this.fetched()?.id === id ? this.fetched() : null)
    );
  });

  readonly missingSelection = computed(
    () => !this.loading() && this.routeItemId() !== null && this.selected() === null,
  );

  /** The entry the page describes: the admitted one, or the proposed one while the agent is not admitted yet. */
  readonly entry = computed<CatalogEntry | null>(() => {
    const view = this.selected();
    return view ? displayedEntry(view) : null;
  });

  /** True when the page shows a proposed entry because nothing is admitted yet. */
  readonly showsProposal = computed(() => {
    const view = this.selected();
    return view !== null && view.entry === null && view.pending?.entry != null;
  });

  readonly facts = computed<readonly CatalogFact[]>(() => {
    const view = this.selected();
    const entry = this.entry();
    if (!view || !entry) return [];
    const facts: CatalogFact[] = [
      { label: 'Agent', value: view.id, code: true },
      { label: 'Version', value: entry.version },
      {
        label: 'Owner',
        value: entry.owner.contact
          ? `${entry.owner.name} (${entry.owner.contact})`
          : entry.owner.name,
      },
    ];
    if (entry.plugin) {
      facts.push({
        label: 'Plugin',
        value: pinned(entry.plugin.source, entry.plugin.ref),
        code: true,
      });
    }
    if (entry.tags?.length) facts.push({ label: 'Tags', value: entry.tags.join(', ') });
    return facts;
  });

  readonly skills = computed(() => this.entry()?.skills ?? []);
  readonly mcpServers = computed(() => this.entry()?.mcpServers ?? []);

  readonly pending = computed(() => {
    const view = this.selected();
    if (!view?.pending) return null;
    return {
      headline: pendingHeadline(view.pending.action, view.pending.entry?.version ?? null),
      note: view.pending.note,
      proposedBy: view.pending.proposedBy,
      proposedAt: this.when(view.pending.proposedAt),
      gateItemId: view.gateItemId,
    };
  });

  /** Gate items and upstream pulls together, newest first. */
  readonly history = computed<readonly CatalogHistoryRow[]>(() => {
    const gate = this.historyItems().map((item) => ({
      at: item.submittedAt,
      row: {
        key: item.gateItemId,
        gateItemId: item.gateItemId,
        pull: null,
        title: item.proposal.title,
        badge: GATE_STATUS_VIEW[item.status].label,
        badgeVariant: GATE_STATUS_VIEW[item.status].variant,
        sentBy: item.submittedByName,
        sentAt: this.when(item.submittedAt),
        decided:
          item.decidedByName && item.decidedAt
            ? `${item.decidedByName}, ${this.when(item.decidedAt)}`
            : null,
        comment: item.decisionComment,
      } satisfies CatalogHistoryRow,
    }));
    const pulls = (this.selected()?.pulls ?? []).map((pull, index) => ({
      at: pull.pulledAt,
      row: {
        key: `pull-${index}`,
        gateItemId: null,
        pull: { uri: pull.uri, hash: pull.hash, revision: pull.revision },
        title: pull.version
          ? `${PULL_TITLES[pull.action]}, version ${pull.version}`
          : PULL_TITLES[pull.action],
        badge: 'Pulled',
        badgeVariant: 'secondary',
        sentBy: pull.pulledBy,
        sentAt: this.when(pull.pulledAt),
        decided: `From ${pull.source}`,
        comment: null,
      } satisfies CatalogHistoryRow,
    }));
    return [...gate, ...pulls]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .map((entry) => entry.row);
  });

  /** The changes the open agent allows now. One sent back by the Gate can be revised with the same action. */
  readonly proposalOptions = computed<readonly CatalogProposalOption[]>(() => {
    const view = this.selected();
    if (!view) return [];
    if (view.pending) {
      return view.gateStatus === 'declined'
        ? [{ action: view.pending.action, label: 'Revise the proposal' }]
        : [];
    }
    switch (view.status) {
      case 'admitted':
        return [
          { action: 'update', label: 'Propose an update' },
          { action: 'retire', label: 'Propose retirement' },
        ];
      case 'retired':
        return [{ action: 'admit', label: 'Propose re-admission' }];
      case 'unlisted':
        return [{ action: 'admit', label: 'Propose admission' }];
      default:
        return [];
    }
  });

  /** The Gate item the last proposal filed, while the page shows the agent it belongs to. */
  readonly sentGateItemId = computed(() => {
    const sent = this.sent();
    return sent !== null && this.selected()?.gateItemId === sent ? sent : null;
  });

  readonly composerTitle = computed(() => {
    const action = this.composing();
    const name = this.entry()?.name;
    if (action === 'admit') return name ? `Admit ${name}` : 'Propose a new agent';
    if (action === 'update') return `Update ${name ?? ''}`;
    if (action === 'retire') return `Retire ${name ?? ''}`;
    return '';
  });

  constructor() {
    this.bus.on('catalog.*', () => void this.refresh(), this.destroyRef);
    this.bus.on('gate.*', () => void this.refresh(), this.destroyRef);

    effect(() => {
      this.routeItemId();
      untracked(() => this.cancelProposal());
    });

    effect(() => {
      const entry = this.entry();
      this.nav.setBreadcrumbs(entry ? [{ label: entry.name }] : []);
    });

    effect(() => {
      const id = this.routeItemId();
      if (id && !this.loading() && !this.entries().some((view) => view.id === id)) {
        void this.fetch(id);
      }
    });

    effect(() => {
      const id = this.routeItemId();
      // The first load is started by refresh(); after that, a new route loads its own history.
      if (!untracked(this.loading)) void this.loadHistory(id);
    });

    this.nav.setCommandBar([
      { id: 'catalog-refresh', label: 'Refresh', execute: () => void this.refresh() },
    ]);
    void this.refresh();
  }

  async refresh(): Promise<void> {
    try {
      const { data, isLiveHost } = await this.ops.list();
      this.entries.set(data.entries);
      this.unavailableReason.set(
        data.available ? null : (data.reason ?? 'The host has no catalog folder.'),
      );
      this.isLiveHost.set(isLiveHost);
      this.loadError.set(null);
    } catch (error) {
      this.loadError.set(messageOf(error));
    } finally {
      this.loading.set(false);
    }
    await this.loadHistory(this.routeItemId());
  }

  setFilter(filter: CatalogFilter): void {
    this.filter.set(filter);
  }

  open(agentId: string): void {
    void this.nav.navigate({ target: 'catalog-agent', id: agentId });
  }

  close(): void {
    void this.nav.navigate({ target: 'catalog-agent' });
  }

  openGateItem(gateItemId: string): void {
    void this.nav.navigate({ target: 'gate-item', id: gateItemId });
  }

  /** Opens the composer for a brand-new agent, starting from a placeholder entry. */
  proposeNewAgent(): void {
    this.startProposal('admit', entryTemplate());
  }

  /** Opens the composer for the open agent, starting from the entry it would change. */
  propose(action: CatalogAction): void {
    const view = this.selected();
    const base = view?.pending?.entry ?? view?.entry ?? null;
    this.startProposal(action, action === 'retire' || !base ? '' : toEntryJson(base));
  }

  cancelProposal(): void {
    this.composing.set(null);
    this.proposalError.set(null);
  }

  async sendProposal(): Promise<void> {
    this.proposalError.set(null);
    await submit(this.proposalForm, async () => {
      const model = this.proposalModel();
      const entry = model.action === 'retire' ? null : parseEntry(model.entryJson);
      const entryId = this.routeItemId() ?? entry?.id;
      if (!entryId) return;
      this.proposing.set(true);
      try {
        const note = model.note.trim();
        const outcome = await this.logger.track(
          `Propose to ${model.action} agent "${entryId}"`,
          () =>
            this.ops.propose({
              entryId,
              action: model.action,
              entry,
              note: note || null,
              evidence: parseEvidence(model.evidence),
            }),
          { 'catalog.entry_id': entryId, 'catalog.action': model.action },
        );
        this.upsert(outcome.entry);
        this.sent.set(outcome.gateItem.gateItemId);
        this.composing.set(null);
        if (this.routeItemId() === null) this.open(entryId);
        else await this.loadHistory(entryId);
      } catch (error) {
        this.proposalError.set(messageOf(error));
      } finally {
        this.proposing.set(false);
      }
    });
  }

  statusLabel(status: CatalogStatus): string {
    return STATUS_VIEW[status].label;
  }

  statusVariant(status: CatalogStatus): BadgeVariant {
    return STATUS_VIEW[status].variant;
  }

  pinned(source: string, ref: string | null): string {
    return pinned(source, ref);
  }

  when(iso: string): string {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? iso : TIME_FORMAT.format(date);
  }

  private startProposal(action: CatalogAction, entryJson: string): void {
    this.proposalModel.set({ ...emptyProposal(action), entryJson });
    this.proposalError.set(null);
    this.sent.set(null);
    this.composing.set(action);
  }

  private upsert(view: CatalogEntryView): void {
    this.entries.update((entries) =>
      entries.some((row) => row.id === view.id)
        ? entries.map((row) => (row.id === view.id ? view : row))
        : [...entries, view],
    );
    if (this.fetched()?.id === view.id) this.fetched.set(view);
  }

  private async fetch(agentId: string): Promise<void> {
    try {
      this.fetched.set(await this.ops.get(agentId));
    } catch {
      this.fetched.set(null);
    }
  }

  private async loadHistory(agentId: string | null): Promise<void> {
    if (!agentId) {
      this.historyItems.set([]);
      return;
    }
    this.historyLoading.set(true);
    try {
      const items = await this.ops.history(agentId);
      if (untracked(this.routeItemId) !== agentId) return;
      this.historyItems.set(items);
      this.historyError.set(null);
    } catch (error) {
      this.historyError.set(messageOf(error));
    } finally {
      this.historyLoading.set(false);
    }
  }
}

function emptyProposal(action: CatalogAction): CatalogProposalFormModel {
  return { action, entryJson: '', note: '', evidence: '' };
}

function matches(status: CatalogStatus, filter: CatalogFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'admitted':
      return status === 'admitted' || status === 'change_pending';
    case 'waiting':
      return status === 'proposed' || status === 'change_pending';
    case 'retired':
      return status === 'retired';
  }
}

function madeOf(entry: CatalogEntry): string {
  const parts: string[] = [];
  const skills = entry.skills?.length ?? 0;
  const servers = entry.mcpServers?.length ?? 0;
  if (skills) parts.push(`${skills} ${skills === 1 ? 'skill' : 'skills'}`);
  if (servers) parts.push(`${servers} MCP ${servers === 1 ? 'server' : 'servers'}`);
  return parts.join(', ');
}

function pinned(source: string, ref: string | null): string {
  return ref ? `${source}@${ref}` : source;
}

function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
