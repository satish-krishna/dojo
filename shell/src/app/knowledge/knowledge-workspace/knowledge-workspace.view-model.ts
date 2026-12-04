import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { form, submit, validateStandardSchema } from '@angular/forms/signals';
import {
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_EVENT_TOPICS,
  DOJO_GATED_SAVE,
  DOJO_NAV,
  DOJO_STATUS_MESSAGES,
} from '@satish-krishna/dojo-shell-contract';
import { KnowledgeOperations } from '../../operations/knowledge.operations';
import {
  type AddSystemFormModel,
  type DraftIntentFormModel,
  type FreshnessManifestFormModel,
  type KnowledgeDiffResponse,
  type KnowledgeFreshnessResponse,
  type KnowledgeOverviewResponse,
  type KnowledgeScreenshot,
  type KnowledgeSearchResponse,
  type KnowledgeSystemDetailResponse,
  type KnowledgeSystemSummary,
  addSystemSchema,
  draftIntentSchema,
  freshnessManifestSchema,
} from '../knowledge.models';
import { SAMPLE_OUTDATED_MANIFEST_JSON } from '../knowledge.sample-fallback';

/**
 * Component-scoped ViewModel for the multi-system Knowledge Base workspace.
 * Consumes only the Dojo shell contract tokens and KnowledgeOperations over jig's transport seam.
 */
@Injectable()
export class KnowledgeWorkspaceViewModel {
  private readonly ops = inject(KnowledgeOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly nav = inject(DOJO_NAV);
  private readonly bus = inject(DOJO_EVENT_BUS);
  private readonly gatedSave = inject(DOJO_GATED_SAVE);
  private readonly statusMessages = inject(DOJO_STATUS_MESSAGES, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly isLiveHost = signal(false);
  readonly overview = signal<KnowledgeOverviewResponse | null>(null);
  readonly selectedSystemId = signal<string | null>(null);
  readonly selectedDetail = signal<KnowledgeSystemDetailResponse | null>(null);
  readonly selectedDiff = signal<KnowledgeDiffResponse | null>(null);
  readonly bundleSystemIds = signal<readonly string[]>([]);
  readonly searchQuery = signal('');
  readonly searchResult = signal<KnowledgeSearchResponse | null>(null);
  readonly freshnessResult = signal<KnowledgeFreshnessResponse | null>(null);
  readonly freshnessError = signal<string | null>(null);
  readonly statusMessage = signal<string | null>(null);
  readonly busy = signal(false);

  private readonly addSystemModel = signal<AddSystemFormModel>({
    systemId: '',
    name: '',
    owner: '',
    domain: '',
    version: '1.0.0',
    summary: '',
    sharePointUrl: '',
  });
  readonly addSystemForm = form(this.addSystemModel, (path) => validateStandardSchema(path, addSystemSchema));

  private readonly draftIntentModel = signal<DraftIntentFormModel>({
    title: '',
    targetSystems: 'acme-billing, acme-claims',
    bodyMarkdown: '',
  });
  readonly draftIntentForm = form(this.draftIntentModel, (path) => validateStandardSchema(path, draftIntentSchema));

  private readonly freshnessModel = signal<FreshnessManifestFormModel>({
    manifestJson: SAMPLE_OUTDATED_MANIFEST_JSON,
  });
  readonly freshnessForm = form(this.freshnessModel, (path) => validateStandardSchema(path, freshnessManifestSchema));

  readonly systems = computed(() => this.overview()?.systems ?? []);
  readonly workspaces = computed(() => this.overview()?.workspaces ?? []);
  readonly articles = computed(() => this.overview()?.articles ?? []);
  readonly landscape = computed(() => this.overview()?.landscape ?? null);
  readonly outdatedSystems = computed(() => this.systems().filter((s) => s.updateAvailable));
  readonly gateTerm = computed(() => this.brand.terms().gate);
  readonly selectedBundleCount = computed(() => this.bundleSystemIds().length);

  constructor() {
    this.statusMessages?.register('knowledge.bundling', [
      'Packing CLAUDE.md, consumer skills, and UI screenshots into a tidy workspace…',
      'Synthesizing cross-system landscape and shared concepts automatically…',
      'Computing SHA-256 checksums so freshness checks stay deterministic…',
      'Assembling the offline index.html viewer for zero-Git browsing…',
    ]);

    this.nav.setCommandBar([
      {
        id: 'download-bundle',
        label: 'Download Claude bundle',
        primary: true,
        disabled: computed(() => this.selectedBundleCount() === 0 || this.busy()),
        execute: () => {
          void this.downloadSelectedBundle();
        },
      },
      {
        id: 'refresh-kb',
        label: 'Refresh',
        disabled: this.busy,
        execute: () => {
          void this.refresh();
        },
      },
    ]);

    this.bus.on(
      DOJO_EVENT_TOPICS.gateDecisionRecorded,
      () => {
        void this.refresh();
      },
      this.destroyRef,
    );

    this.bus.on(
      'knowledge.*',
      () => {
        void this.refresh();
      },
      this.destroyRef,
    );

    void this.refresh();
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      const { data, isLiveHost } = await this.ops.overview();
      this.overview.set(data);
      this.isLiveHost.set(isLiveHost);

      const currentSelected = this.selectedSystemId();
      const validSelection =
        currentSelected && data.systems.some((s) => s.systemId === currentSelected)
          ? currentSelected
          : (data.systems[0]?.systemId ?? null);

      if (this.bundleSystemIds().length === 0 && data.systems.length > 0) {
        this.bundleSystemIds.set(data.systems.map((s) => s.systemId));
      }

      if (validSelection) {
        await this.selectSystem(validSelection);
      }

      const initialSearch = await this.ops.search(this.searchQuery());
      this.searchResult.set(initialSearch);
    } finally {
      this.loading.set(false);
    }
  }

  async selectSystem(systemId: string): Promise<void> {
    this.selectedSystemId.set(systemId);
    const [detail, diff] = await Promise.all([this.ops.systemDetail(systemId), this.ops.diff(systemId)]);
    this.selectedDetail.set(detail);
    this.selectedDiff.set(diff);
    if (detail) {
      this.nav.setBreadcrumbs([{ label: detail.current.name }]);
    }
  }

  isInBundle(systemId: string): boolean {
    return this.bundleSystemIds().includes(systemId);
  }

  toggleBundleSystem(systemId: string): void {
    this.bundleSystemIds.update((list) =>
      list.includes(systemId) ? list.filter((id) => id !== systemId) : [...list, systemId],
    );
  }

  async downloadSingleSystem(sys: KnowledgeSystemSummary): Promise<void> {
    await this.runDownload(sys.name, [sys.systemId], []);
  }

  async downloadSelectedBundle(): Promise<void> {
    const ids = this.bundleSystemIds();
    if (ids.length === 0) return;
    const articleIds = this.articles().map((a) => a.articleId);
    const label = ids.length === 1 ? (this.systems().find((s) => s.systemId === ids[0])?.name ?? ids[0]) : 'Multi-System Knowledge Base';
    await this.runDownload(label, ids, articleIds);
  }

  async downloadWorkspaceBundle(name: string, systemIds: readonly string[], articleIds: readonly string[]): Promise<void> {
    await this.runDownload(name, systemIds, articleIds);
  }

  async onSearchInput(query: string): Promise<void> {
    this.searchQuery.set(query);
    const res = await this.ops.search(query);
    this.searchResult.set(res);
  }

  screenshotSrc(systemId: string, shot: KnowledgeScreenshot): string {
    return this.ops.screenshotUrl(systemId, shot.file, shot.previewDataUrl);
  }

  loadSampleOutdatedManifest(): void {
    this.freshnessModel.set({ manifestJson: SAMPLE_OUTDATED_MANIFEST_JSON });
    this.freshnessError.set(null);
  }

  async checkLocalFreshness(): Promise<void> {
    this.freshnessError.set(null);
    await submit(this.freshnessForm, async () => {
      try {
        const parsed = JSON.parse(this.freshnessModel().manifestJson) as {
          systems?: { systemId?: string; version?: string; sha256?: string }[];
        };
        if (!Array.isArray(parsed.systems) || parsed.systems.length === 0) {
          this.freshnessError.set('Manifest JSON must contain a non-empty "systems" array.');
          return;
        }
        const systems = parsed.systems
          .filter((s): s is { systemId: string; version: string; sha256?: string } =>
            typeof s.systemId === 'string' && typeof s.version === 'string',
          )
          .map((s) => ({ systemId: s.systemId, version: s.version, sha256: s.sha256 ?? null }));
        const result = await this.ops.checkFreshness({ systems });
        this.freshnessResult.set(result);
      } catch {
        this.freshnessError.set('Could not parse JSON. Paste the contents of workspace-manifest.json.');
      }
    });
  }

  async submitNewSystem(closeDialog: () => void): Promise<void> {
    await submit(this.addSystemForm, async () => {
      this.busy.set(true);
      try {
        const values = this.addSystemModel();
        const draft = await this.ops.createDraft({
          kind: 'system-register',
          systemId: values.systemId.trim(),
          name: values.name.trim(),
          owner: values.owner.trim(),
          domain: values.domain.trim(),
          version: values.version.trim(),
          summary: values.summary.trim(),
          sharePointUrl: values.sharePointUrl.trim() || undefined,
          tags: ['registered'],
        });
        await this.submitToGate(draft, values.name.trim());
        this.addSystemModel.set({
          systemId: '',
          name: '',
          owner: '',
          domain: '',
          version: '1.0.0',
          summary: '',
          sharePointUrl: '',
        });
        closeDialog();
      } finally {
        this.busy.set(false);
      }
    });
  }

  async submitDraftIntent(closeDialog: () => void): Promise<void> {
    await submit(this.draftIntentForm, async () => {
      this.busy.set(true);
      try {
        const values = this.draftIntentModel();
        const targetSystems = values.targetSystems
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const draft = await this.ops.createDraft({
          kind: 'intent',
          systemId: targetSystems[0] ?? 'multi-system',
          title: values.title.trim(),
          summary: `Intent targeting ${targetSystems.join(', ')}`,
          bodyMarkdown: values.bodyMarkdown.trim(),
          targetSystems,
        });
        await this.submitToGate(draft, values.title.trim());
        this.draftIntentModel.set({
          title: '',
          targetSystems: this.bundleSystemIds().join(', ') || 'acme-billing, acme-claims',
          bodyMarkdown: '',
        });
        closeDialog();
      } finally {
        this.busy.set(false);
      }
    });
  }

  private async runDownload(
    workspaceName: string,
    systemIds: readonly string[],
    articleIds: readonly string[],
  ): Promise<void> {
    this.busy.set(true);
    try {
      const result = await this.ops.downloadBundle(workspaceName, systemIds, articleIds);
      this.statusMessage.set(
        `Downloaded ${result.fileName} (${systemIds.length} system${systemIds.length === 1 ? '' : 's'}). Open the extracted folder in Claude Desktop or Claude Code to start asking questions.`,
      );
      this.bus.publish({
        type: DOJO_EVENT_TOPICS.moduleNotification,
        sourceModule: 'knowledge',
        payload: { workspaceName, systemIds, fileName: result.fileName },
        notification: {
          title: 'Knowledge Base bundle downloaded',
          detail: `${result.fileName} includes CLAUDE.md, skills, screenshots, and workspace-manifest.json.`,
          severity: 'success',
        },
      });
      await this.refresh();
    } finally {
      this.busy.set(false);
    }
  }

  private async submitToGate(
    draft: Awaited<ReturnType<KnowledgeOperations['createDraft']>>,
    label: string,
  ): Promise<void> {
    try {
      const gateResult = await this.gatedSave.submit({
        moduleId: 'knowledge',
        resourceType: draft.resourceType,
        resourceId: draft.resourceId,
        action: draft.action,
        title: draft.title,
        summary: draft.summary,
        draftRef: draft.draftRef,
        draftHash: draft.draftHash,
        preview: { format: 'markdown', content: draft.previewMarkdown },
        idempotencyKey: `kb-${draft.draftRef}-${Date.now()}`,
      });
      this.statusMessage.set(`Submitted "${label}" to ${this.gateTerm()} (${gateResult.gateItemId}).`);
    } catch {
      // Standalone preview without live Gate API: publish an in-app notification so the flow stays visible.
      this.bus.publish({
        type: DOJO_EVENT_TOPICS.gateSubmissionCreated,
        sourceModule: 'knowledge',
        payload: { draftRef: draft.draftRef, resourceId: draft.resourceId },
        notification: {
          title: draft.title,
          detail: `Draft prepared (${draft.draftRef}). Connect the host to complete ${this.gateTerm()} approval.`,
          severity: 'waiting',
        },
      });
      this.statusMessage.set(`Prepared draft "${label}" (${draft.draftRef}) for ${this.gateTerm()}.`);
    }
  }
}
