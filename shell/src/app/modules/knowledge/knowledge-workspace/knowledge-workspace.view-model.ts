import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { form, submit, validateStandardSchema } from '@angular/forms/signals';
import {
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_EVENT_TOPICS,
  DOJO_GATED_SAVE,
  DOJO_NAV,
  DOJO_STATUS_MESSAGES,
  createDojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import { DesktopSettingsOperations } from '../../../operations/desktop-settings.operations';
import { KnowledgeOperations } from '../knowledge.operations';
import {
  DISTRIBUTION_TYPE_OPTIONS,
  type AddSystemFormModel,
  type DraftIntentFormModel,
  type FreshnessManifestFormModel,
  type KnowledgeDiffResponse,
  type KnowledgeDistributionType,
  type KnowledgeFreshnessResponse,
  type KnowledgeOverviewResponse,
  type KnowledgeScreenshot,
  type KnowledgeSearchResponse,
  type KnowledgeSystemDetailResponse,
  type KnowledgeSystemSummary,
  type KnowledgeSystemVersion,
  type KnowledgeUpstreamProbe,
  type RuntimeSourceFormModel,
  addSystemSchema,
  draftIntentSchema,
  freshnessManifestSchema,
  runtimeSourceSchema,
} from '../knowledge.models';
import { SAMPLE_OUTDATED_MANIFEST_JSON } from '../knowledge.sample-fallback';
import { formatDocLabel, hasMermaidBlock, sortDocFileNames } from '../../../shared/markdown/markdown-ast';

export type KnowledgeWorkspaceTab = 'systems' | 'docs' | 'explore' | 'articles';

export interface KnowledgeDocEntry {
  readonly file: string;
  readonly label: string;
  readonly markdown: string;
  readonly hasDiagram: boolean;
}

/**
 * Component-scoped ViewModel for the multi-system Knowledge Base workspace.
 * Consumes only the Dojo shell contract tokens and KnowledgeOperations over jig's transport seam.
 */
@Injectable()
export class KnowledgeWorkspaceViewModel {
  private readonly ops = inject(KnowledgeOperations);
  private readonly settingsOps = inject(DesktopSettingsOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly nav = inject(DOJO_NAV);
  private readonly bus = inject(DOJO_EVENT_BUS);
  private readonly logger = createDojoLogger(this.bus, 'knowledge');
  private readonly gatedSave = inject(DOJO_GATED_SAVE);
  private readonly statusMessages = inject(DOJO_STATUS_MESSAGES, { optional: true });
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(true);
  readonly isLiveHost = signal(false);
  readonly overview = signal<KnowledgeOverviewResponse | null>(null);
  readonly activeTab = signal<KnowledgeWorkspaceTab>('docs');
  readonly focusMode = signal(false);
  readonly selectedSystemId = signal<string | null>(null);
  readonly selectedDetail = signal<KnowledgeSystemDetailResponse | null>(null);
  readonly selectedDiff = signal<KnowledgeDiffResponse | null>(null);
  readonly selectedDocFile = signal<string>('overview.md');
  readonly docFilterQuery = signal('');
  readonly showRawMarkdown = signal(false);
  readonly docCopied = signal(false);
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

  private readonly runtimeSourceModel = signal<RuntimeSourceFormModel>({
    systemId: '',
    name: '',
    owner: '',
    domain: 'Platform',
    summary: '',
    distributionType: 'github-release',
    baseLocation: '',
    channel: '',
    assetName: '',
    pointerAsset: '',
    pageId: '',
    authProfileRef: '',
  });
  readonly runtimeSourceForm = form(this.runtimeSourceModel, (path) =>
    validateStandardSchema(path, runtimeSourceSchema),
  );

  readonly distributionOptions = DISTRIBUTION_TYPE_OPTIONS;
  readonly assistantName = signal('Claude Code');
  readonly upstreamProbes = signal<Readonly<Record<string, KnowledgeUpstreamProbe>>>({});
  readonly selectedUpstreamProbe = computed(() => {
    const id = this.selectedSystemId();
    return id ? (this.upstreamProbes()[id] ?? null) : null;
  });

  private readonly moduleMeta = this.brand.moduleMeta('knowledge');
  /** The changes module, where a repository source's hoshin changes are worked; null where a deployment has none. */
  readonly changesModule = this.brand.moduleMeta('changes');
  readonly moduleLabel = computed(() => this.moduleMeta()?.label ?? 'Knowledge base');
  readonly moduleIcon = computed(() => this.moduleMeta()?.icon ?? 'icon:book-open');
  readonly systems = computed(() => this.overview()?.systems ?? []);
  readonly workspaces = computed(() => this.overview()?.workspaces ?? []);
  readonly articles = computed(() => this.overview()?.articles ?? []);
  readonly landscape = computed(() => this.overview()?.landscape ?? null);
  readonly outdatedSystems = computed(() => this.systems().filter((s) => s.updateAvailable));
  readonly gateTerm = computed(() => this.brand.terms().gate);
  readonly selectedBundleCount = computed(() => this.bundleSystemIds().length);

  readonly allDocEntries = computed<readonly KnowledgeDocEntry[]>(() => {
    const files = this.selectedDetail()?.current.markdownFiles;
    if (!files) return [];
    return sortDocFileNames(Object.keys(files)).map((file) => {
      const markdown = files[file] ?? '';
      return {
        file,
        label: formatDocLabel(file),
        markdown,
        hasDiagram: hasMermaidBlock(markdown),
      };
    });
  });

  readonly filteredDocEntries = computed<readonly KnowledgeDocEntry[]>(() => {
    const q = this.docFilterQuery().trim().toLowerCase();
    const entries = this.allDocEntries();
    if (!q) return entries;
    return entries.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.file.toLowerCase().includes(q) ||
        entry.markdown.toLowerCase().includes(q),
    );
  });

  readonly activeDocEntry = computed<KnowledgeDocEntry | null>(() => {
    const all = this.allDocEntries();
    if (all.length === 0) return null;
    const desired = this.selectedDocFile();
    return all.find((e) => e.file === desired) ?? all[0];
  });

  constructor() {
    this.statusMessages?.register('knowledge.bundling', [
      'Packing CLAUDE.md, consumer skills, and UI screenshots into a tidy workspace…',
      'Synthesizing cross-system landscape and shared concepts automatically…',
      'Computing SHA-256 checksums so freshness checks stay deterministic…',
      'Assembling the offline index.html viewer for zero-Git browsing…',
    ]);

    this.bus.on(
      DOJO_EVENT_TOPICS.gateDecisionRecorded,
      () => {
        void this.refresh();
      },
      this.destroyRef,
    );

    // An approved change is applied after the decision, so refresh again once the Gate reports it applied.
    this.bus.on(
      'gate.effect.applied',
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

    void this.loadAssistantSettings();
    void this.refresh();
  }

  private async loadAssistantSettings(): Promise<void> {
    try {
      const snap = await this.settingsOps.load();
      if (snap.effectiveAssistantName) {
        this.assistantName.set(snap.effectiveAssistantName);
      }
    } catch {
      // Keep default label if settings cannot be loaded.
    }
  }

  async refresh(): Promise<void> {
    this.loading.set(true);
    try {
      await this.logger.track('Refresh knowledge catalog', async () => {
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
          await this.loadSystem(validSelection);
        }

        const initialSearch = await this.ops.search(this.searchQuery());
        this.searchResult.set(initialSearch);
      });
    } finally {
      this.loading.set(false);
    }
  }

  async selectSystem(systemId: string): Promise<void> {
    await this.logger.track(`Select system ${systemId}`, () => this.loadSystem(systemId), {
      'kb.system_id': systemId,
    });
  }

  private async loadSystem(systemId: string): Promise<void> {
    this.selectedSystemId.set(systemId);
    const [detail, diff] = await Promise.all([this.ops.systemDetail(systemId), this.ops.diff(systemId)]);
    this.selectedDetail.set(detail);
    this.selectedDiff.set(diff);
    this.showRawMarkdown.set(false);
    if (detail) {
      const files = sortDocFileNames(Object.keys(detail.current.markdownFiles ?? {}));
      if (files.length > 0 && !files.includes(this.selectedDocFile())) {
        this.selectedDocFile.set(files[0]);
      }
      this.nav.setBreadcrumbs([{ label: detail.current.name }]);
    }
  }

  setActiveTab(tab: string): void {
    if (tab === 'systems' || tab === 'docs' || tab === 'explore' || tab === 'articles') {
      if (this.activeTab() !== tab) {
        this.logger.action(`Switched view to ${tab}`, { 'ui.tab': tab });
      }
      this.activeTab.set(tab);
      if (tab !== 'docs') {
        this.focusMode.set(false);
      }
    }
  }

  onSystemSelect(systemId: string | null | undefined): void {
    if (systemId && systemId !== this.selectedSystemId()) {
      void this.selectSystem(systemId);
    }
  }

  toggleFocusMode(): void {
    const next = !this.focusMode();
    this.focusMode.set(next);
    this.logger.action(next ? 'Entered focus view' : 'Exited focus view', { 'ui.focus_mode': next });
  }

  exitFocusMode(): void {
    if (this.focusMode()) {
      this.focusMode.set(false);
      this.logger.action('Exited focus view', { 'ui.focus_mode': false });
    }
  }

  selectDocFile(file: string): void {
    this.selectedDocFile.set(file);
    this.showRawMarkdown.set(false);
    this.logger.action(`Opened document ${file}`, {
      'kb.system_id': this.selectedSystemId() ?? 'unknown',
      'kb.doc_file': file,
    });
  }

  onDocFilterInput(query: string): void {
    this.docFilterQuery.set(query);
  }

  toggleRawMarkdown(): void {
    this.showRawMarkdown.update((v) => !v);
  }

  copyActiveDoc(): void {
    const doc = this.activeDocEntry();
    if (!doc) return;
    globalThis.navigator?.clipboard?.writeText(doc.markdown).catch(() => {});
    this.docCopied.set(true);
    globalThis.setTimeout(() => this.docCopied.set(false), 1800);
    this.logger.action(`Copied document ${doc.file}`, {
      'kb.system_id': this.selectedSystemId() ?? 'unknown',
      'kb.doc_file': doc.file,
    });
  }

  async openSystemDocs(systemId: string, docFile?: string): Promise<void> {
    if (this.selectedSystemId() !== systemId) {
      await this.selectSystem(systemId);
    }
    if (docFile) {
      this.selectedDocFile.set(docFile);
    }
    this.showRawMarkdown.set(false);
    this.activeTab.set('docs');
    this.logger.action(`Opened docs for ${systemId}`, {
      'kb.system_id': systemId,
      ...(docFile ? { 'kb.doc_file': docFile } : {}),
    });
  }

  async onLandscapeNodeSelect(selection: { readonly nodeId: string; readonly label: string }): Promise<void> {
    const normNode = selection.nodeId.toLowerCase().replace(/[^a-z0-9]/g, '');
    const normLabel = selection.label.toLowerCase();
    const match = this.systems().find((sys) => {
      const normId = sys.systemId.toLowerCase().replace(/[^a-z0-9]/g, '');
      return normId === normNode || normLabel.includes(sys.name.toLowerCase()) || normLabel.includes(sys.systemId.toLowerCase());
    });
    if (match) {
      await this.openSystemDocs(match.systemId, 'overview.md');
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
        const result = await this.logger.track(
          'Check local workspace freshness',
          () => this.ops.checkFreshness({ systems }),
          { 'kb.systems_count': systems.length },
        );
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

  /** Opens the changes module on a repository source: its hoshin changes, worked in the host's work clone. */
  openChanges(systemId: string): void {
    void this.nav.navigate({ target: 'module', moduleId: 'changes', path: systemId });
  }

  distributionLabel(type: string | null | undefined): string {
    const found = DISTRIBUTION_TYPE_OPTIONS.find((opt) => opt.value === type);
    return found?.label ?? type ?? 'Not configured';
  }

  setDistributionType(value: string | null | undefined): void {
    if (!value) return;
    this.runtimeSourceModel.update((cur) => ({ ...cur, distributionType: value as KnowledgeDistributionType }));
  }

  prepareNewRuntimeSource(): void {
    this.runtimeSourceModel.set({
      systemId: '',
      name: '',
      owner: '',
      domain: 'Platform',
      summary: '',
      distributionType: 'github-release',
      baseLocation: '',
      channel: '',
      assetName: '',
      pointerAsset: '',
      pageId: '',
      authProfileRef: '',
    });
  }

  prepareEditSystemSource(sys: KnowledgeSystemVersion): void {
    const dist = sys.distribution;
    this.runtimeSourceModel.set({
      systemId: sys.systemId,
      name: sys.name,
      owner: sys.owner,
      domain: sys.domain,
      summary: sys.summary,
      distributionType: dist?.type ?? 'github-release',
      baseLocation: dist?.baseLocation ?? sys.sharePointUrl ?? '',
      channel: dist?.type === 'repository' ? (dist.channel ?? '') : '',
      assetName: dist?.assetName ?? `${sys.systemId}-knowledge-workspace.zip`,
      pointerAsset: dist?.pointerAsset ?? `${sys.systemId}-latest.json`,
      pageId: dist?.pageId ?? '',
      authProfileRef: dist?.authProfileRef ?? '',
    });
  }

  async submitRuntimeSource(closeDialog: () => void): Promise<void> {
    await submit(this.runtimeSourceForm, async () => {
      const m = this.runtimeSourceModel();
      const systemId = m.systemId.trim();
      this.busy.set(true);
      try {
        const distribution = {
          type: m.distributionType,
          baseLocation: m.baseLocation.trim(),
          channel: m.distributionType === 'repository' ? m.channel.trim() || null : null,
          assetName: m.assetName.trim() || null,
          pointerAsset: m.pointerAsset.trim() || null,
          pageId: m.pageId.trim() || null,
          authProfileRef: m.authProfileRef.trim() || null,
        };
        const exists = this.systems().some((s) => s.systemId === systemId);
        await this.logger.track(
          exists ? `Update source for ${systemId}` : `Register runtime source ${systemId}`,
          async () => {
            if (exists) {
              await this.ops.updateDistribution(systemId, distribution);
              this.statusMessage.set(
                `Updated distribution source for ${m.name} (${this.distributionLabel(distribution.type)}).`,
              );
            } else {
              await this.ops.registerSource({
                systemId,
                name: m.name.trim(),
                owner: m.owner.trim(),
                domain: m.domain.trim(),
                summary: m.summary.trim(),
                distribution,
              });
              this.statusMessage.set(
                `Added runtime Knowledge Base module "${m.name.trim()}" (${this.distributionLabel(distribution.type)}). Click Pull latest to fetch its package.`,
              );
            }
          },
          { 'kb.system_id': systemId, 'kb.distribution_type': distribution.type },
        );
        await this.refresh();
        await this.selectSystem(systemId);
        closeDialog();
      } catch (err) {
        this.statusMessage.set(`Could not save Knowledge Base source: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        this.busy.set(false);
      }
    });
  }

  async checkAllUpstream(): Promise<void> {
    this.busy.set(true);
    try {
      const probes = await this.logger.track('Check upstream knowledge sources', () => this.ops.checkUpstream());
      const map: Record<string, KnowledgeUpstreamProbe> = {};
      for (const p of probes) map[p.systemId] = p;
      this.upstreamProbes.set(map);
      const updates = probes.filter((p) => p.status === 'update-available').length;
      this.statusMessage.set(
        updates > 0
          ? `Upstream check complete: ${updates} system${updates === 1 ? '' : 's'} have a newer package ready to pull.`
          : `Checked ${probes.length} configured source${probes.length === 1 ? '' : 's'}: all reachable systems are current.`,
      );
    } finally {
      this.busy.set(false);
    }
  }

  async checkSystemUpstream(systemId: string): Promise<void> {
    this.busy.set(true);
    try {
      const probes = await this.logger.track(
        `Check upstream for ${systemId}`,
        () => this.ops.checkUpstream(systemId),
        { 'kb.system_id': systemId },
      );
      if (probes.length > 0) {
        const probe = probes[0];
        this.upstreamProbes.update((cur) => ({ ...cur, [systemId]: probe }));
        this.statusMessage.set(probe.detail);
      }
    } finally {
      this.busy.set(false);
    }
  }

  async pullSystemUpstream(systemId: string): Promise<void> {
    this.busy.set(true);
    try {
      const res = await this.logger.track(
        `Pull upstream package for ${systemId}`,
        () => this.ops.pullUpstream(systemId),
        { 'kb.system_id': systemId },
      );
      this.statusMessage.set(res.detail);
      await this.refresh();
      await this.selectSystem(systemId);
    } catch (err) {
      this.statusMessage.set(`Upstream pull failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      this.busy.set(false);
    }
  }

  async launchSelectedAssistant(): Promise<void> {
    const selected = this.bundleSystemIds();
    if (selected.length === 0) return;
    this.busy.set(true);
    try {
      const name = selected.length === 1 ? `${selected[0]}-workspace` : 'multi-system-knowledge-workspace';
      const result = await this.logger.track(
        `Launch ${this.assistantName()}`,
        () =>
          this.ops.launchAssistant(
            name,
            selected,
            this.articles().map((a) => a.articleId),
          ),
        { 'kb.workspace': name, 'kb.systems_count': selected.length },
      );
      this.statusMessage.set(
        result.launchedDirectly
          ? `Launched ${result.assistantName} in ${result.targetDir} using "${result.command}".`
          : `Downloaded ${result.targetDir}. Unzip it and launch ${result.assistantName} with: ${result.command}`,
      );
    } catch (err) {
      this.statusMessage.set(
        `Could not launch ${this.assistantName()}: ${err instanceof Error ? err.message : String(err)} (configure the launch command in Settings).`,
      );
    } finally {
      this.busy.set(false);
    }
  }

  private async runDownload(
    workspaceName: string,
    systemIds: readonly string[],
    articleIds: readonly string[],
  ): Promise<void> {
    this.busy.set(true);
    try {
      const result = await this.logger.track(
        `Download bundle "${workspaceName}"`,
        () => this.ops.downloadBundle(workspaceName, systemIds, articleIds),
        { 'kb.workspace': workspaceName, 'kb.systems_count': systemIds.length },
      );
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
      this.logger.result(`Prepared standalone draft "${label}" (${draft.draftRef})`, {
        'kb.draft_ref': draft.draftRef,
        'kb.resource_id': draft.resourceId,
      });
      this.statusMessage.set(`Prepared draft "${label}" (${draft.draftRef}) for ${this.gateTerm()}.`);
    }
  }
}
