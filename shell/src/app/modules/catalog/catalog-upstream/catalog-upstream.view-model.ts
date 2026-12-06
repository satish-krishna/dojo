import { Injectable, computed, inject, signal } from '@angular/core';
import { form, submit, validateStandardSchema } from '@angular/forms/signals';
import {
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_NAV,
  createDojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import { CatalogOperations } from '../catalog.operations';
import type {
  CatalogAction,
  CatalogUpstreamCheck,
  CatalogUpstreamConfig,
  CatalogUpstreamPullResult,
} from '../catalog.models';
import {
  type CatalogUpstreamFormModel,
  catalogUpstreamSchema,
  fromUpstreamForm,
  toUpstreamForm,
} from '../catalog-upstream-form';

/** One difference as the table shows it. */
export interface CatalogUpstreamRow {
  readonly id: string;
  readonly name: string;
  readonly change: string;
  readonly versions: string;
  readonly blocked: string | null;
}

const CHANGE_LABELS: Record<CatalogAction, string> = {
  admit: 'Admit',
  update: 'Update',
  retire: 'Retire',
};

/**
 * Component-scoped ViewModel for the catalog's upstream card: where the upstream is (and the form to change it), a
 * check of what differs from this catalog, and a pull that copies each difference straight in, because the person
 * trusts the upstream's own review. An agent waiting on a change in the Gate is left alone. A pull publishes
 * `catalog.upstream.pulled`, which the catalog page refreshes on; each agent's history keeps the file it came from.
 */
@Injectable()
export class CatalogUpstreamViewModel {
  private readonly ops = inject(CatalogOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly nav = inject(DOJO_NAV);
  private readonly bus = inject(DOJO_EVENT_BUS);
  private readonly logger = createDojoLogger(this.bus, 'catalog');

  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);
  readonly config = signal<CatalogUpstreamConfig | null>(null);
  readonly editing = signal(false);
  readonly check = signal<CatalogUpstreamCheck | null>(null);
  readonly pulled = signal<CatalogUpstreamPullResult | null>(null);

  private readonly formModel = signal<CatalogUpstreamFormModel>(toUpstreamForm(null));
  readonly upstreamForm = form(this.formModel, (path) =>
    validateStandardSchema(path, catalogUpstreamSchema),
  );
  readonly formType = computed(() => this.formModel().type);

  private readonly gateMeta = this.brand.moduleMeta('gate');
  readonly gateLabel = computed(() => this.gateMeta()?.label ?? this.brand.terms().gate);

  readonly source = computed(() => {
    const config = this.config();
    if (!config) return null;
    const dir = config.directory ? `, folder ${config.directory}` : '';
    return config.type === 'github'
      ? `GitHub ${config.repository ?? ''} at ${config.ref ?? 'main'}${dir}`
      : `Folder ${config.path ?? ''}${dir}`;
  });

  readonly rows = computed<readonly CatalogUpstreamRow[]>(() =>
    (this.check()?.changes ?? []).map((change) => ({
      id: change.id,
      name: change.name ?? change.id,
      change: CHANGE_LABELS[change.action],
      versions:
        change.action === 'retire'
          ? (change.localVersion ?? '')
          : change.localVersion
            ? `${change.localVersion} to ${change.upstreamVersion ?? ''}`
            : (change.upstreamVersion ?? ''),
      blocked: change.blocked,
    })),
  );

  readonly ready = computed(() => this.rows().filter((row) => row.blocked === null).length);

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    try {
      this.config.set(await this.ops.upstream());
      this.error.set(null);
    } catch (error) {
      this.error.set(messageOf(error));
    } finally {
      this.loading.set(false);
    }
  }

  edit(): void {
    this.formModel.set(toUpstreamForm(this.config()));
    this.error.set(null);
    this.editing.set(true);
  }

  cancelEdit(): void {
    this.editing.set(false);
  }

  setType(type: CatalogUpstreamFormModel['type']): void {
    this.formModel.update((model) => ({ ...model, type }));
  }

  async save(): Promise<void> {
    await submit(this.upstreamForm, async () => {
      await this.run(async () => {
        const saved = await this.logger.track('Set the catalog upstream', () =>
          this.ops.saveUpstream(fromUpstreamForm(this.formModel())),
        );
        this.config.set(saved);
        this.check.set(null);
        this.pulled.set(null);
        this.editing.set(false);
      });
    });
  }

  runCheck(): Promise<void> {
    return this.run(async () => {
      this.pulled.set(null);
      this.check.set(
        await this.logger.track('Check the catalog upstream', () => this.ops.checkUpstream()),
      );
    });
  }

  pull(): Promise<void> {
    return this.run(async () => {
      const result = await this.logger.track('Pull the catalog upstream', () =>
        this.ops.pullUpstream(),
      );
      this.pulled.set(result);
      this.check.set(null);
      const count = result.applied.length;
      this.bus.publish({
        type: 'catalog.upstream.pulled',
        sourceModule: 'catalog',
        payload: result,
        notification: {
          title: `${count} catalog ${count === 1 ? 'change' : 'changes'} pulled`,
          detail: `From ${result.source} at ${result.revision}.`,
          severity: count > 0 ? 'success' : 'info',
        },
      });
    });
  }

  openAgent(agentId: string): void {
    void this.nav.navigate({ target: 'catalog-agent', id: agentId });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.error.set(null);
    this.busy.set(true);
    try {
      await work();
    } catch (error) {
      this.error.set(messageOf(error));
    } finally {
      this.busy.set(false);
    }
  }
}

function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String((error as { message: unknown }).message);
  }
  return String(error);
}
