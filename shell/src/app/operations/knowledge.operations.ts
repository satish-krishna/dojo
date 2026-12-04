import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { INVOKE, Transport, WIRE } from '../transport';
import { DesktopSettingsOperations } from './desktop-settings.operations';
import type {
  KnowledgeDiffResponse,
  KnowledgeDistributionConfig,
  KnowledgeDraftRequest,
  KnowledgeDraftResponse,
  KnowledgeFreshnessRequest,
  KnowledgeFreshnessResponse,
  KnowledgeOverviewResponse,
  KnowledgePullResult,
  KnowledgeRegisterSourceRequest,
  KnowledgeSearchHit,
  KnowledgeSearchResponse,
  KnowledgeSystemDetailResponse,
  KnowledgeSystemSummary,
  KnowledgeUpstreamProbe,
  LaunchAssistantResult,
} from '../knowledge/knowledge.models';
import {
  SAMPLE_BILLING_DIFF,
  SAMPLE_KNOWLEDGE_OVERVIEW,
  SAMPLE_SYSTEM_DETAILS,
} from '../knowledge/knowledge.sample-fallback';

/**
 * Operations facade for the Knowledge Base module over jig's transport seam.
 * When running behind the `.NET` Dojo host (or Tauri with the `.NET` sidecar), every call reaches
 * `/api/modules/knowledge/*`. Under Tauri IPC, bundle downloads sync directly to a local folder and
 * the user's configured AI assistant can be launched straight from that folder.
 * When running standalone (static preview or boot/responsive gates without a backend), it returns
 * clearly marked fictional sample fixtures cleanly with zero console errors.
 */
@Injectable({ providedIn: 'root' })
export class KnowledgeOperations {
  private readonly transport = inject(Transport);
  private readonly settingsOps = inject(DesktopSettingsOperations);
  private readonly wire = inject(WIRE, { optional: true }) ?? 'http';
  private readonly invokeFn = inject(INVOKE, { optional: true });
  private liveHostAvailable: boolean | null = null;
  private sidecarBaseUrl = '';
  private readonly fallbackRuntimeSystems = new Map<string, KnowledgeSystemSummary>();
  private readonly fallbackDistributions = new Map<string, KnowledgeDistributionConfig>();
  private readonly fallbackDownloadedVersions = new Map<string, string>([
    ['acme-billing', '1.0.0'],
    ['acme-claims', '1.0.0'],
  ]);

  async overview(): Promise<{ data: KnowledgeOverviewResponse; isLiveHost: boolean }> {
    try {
      if (this.wire === 'ipc' && this.invokeFn) {
        this.sidecarBaseUrl = await this.invokeFn<string>('knowledge_sidecar_url');
      }
      const res = await firstValueFrom(this.transport.request('knowledge.overview', undefined));
      if (res && Array.isArray(res.systems)) {
        this.liveHostAvailable = true;
        return { data: res, isLiveHost: true };
      }
    } catch {
      // Standalone static preview without the .NET host; serve clearly marked sample fixtures.
    }
    this.liveHostAvailable = false;
    return { data: this.buildFallbackOverview(), isLiveHost: false };
  }

  async systemDetail(systemId: string, version?: string): Promise<KnowledgeSystemDetailResponse | null> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.system', { systemId, version }));
        if (res?.current?.systemId) return res;
      } catch {
        // Fall through to sample fallback.
      }
    }
    const sample = SAMPLE_SYSTEM_DETAILS[systemId];
    if (!sample) return null;
    const downloaded = this.fallbackDownloadedVersions.get(systemId) ?? null;
    return {
      ...sample,
      userDownloadedVersion: downloaded,
      updateAvailable: downloaded !== null && downloaded !== sample.current.version,
    };
  }

  async diff(systemId: string, from?: string, to?: string): Promise<KnowledgeDiffResponse | null> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.diff', { systemId, from, to }));
        if (res?.systemId) return res;
      } catch {
        // Fall through to sample fallback.
      }
    }
    return systemId === 'acme-billing' ? SAMPLE_BILLING_DIFF : null;
  }

  async search(query: string, systems?: readonly string[]): Promise<KnowledgeSearchResponse> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.search', { query, systems }));
        if (res && Array.isArray(res.hits)) return res;
      } catch {
        // Fall through to sample fallback.
      }
    }
    const q = query.trim().toLowerCase();
    const hits: KnowledgeSearchHit[] = [];
    for (const detail of Object.values(SAMPLE_SYSTEM_DETAILS)) {
      const cur = detail.current;
      if (systems?.length && !systems.includes(cur.systemId)) continue;
      for (const cap of cur.capabilities) {
        if (!q || `${cap.id} ${cap.name} ${cap.domain} ${cap.summary}`.toLowerCase().includes(q)) {
          hits.push({
            kind: 'capability',
            id: cap.id,
            title: cap.name,
            systemId: cur.systemId,
            systemName: cur.name,
            status: cap.status,
            summary: cap.summary,
          });
        }
      }
      for (const gap of cur.knownGaps) {
        if (!q || `${gap.id} ${gap.name} ${gap.summary}`.toLowerCase().includes(q)) {
          hits.push({
            kind: 'gap',
            id: gap.id,
            title: gap.name,
            systemId: cur.systemId,
            systemName: cur.name,
            status: 'known-gap',
            summary: gap.summary,
          });
        }
      }
    }
    for (const art of SAMPLE_KNOWLEDGE_OVERVIEW.articles) {
      if (!q || `${art.title} ${art.summary} ${art.category}`.toLowerCase().includes(q)) {
        hits.push({
          kind: 'article',
          id: art.articleId,
          title: art.title,
          systemId: 'kb-articles',
          systemName: art.category,
          status: art.version,
          summary: art.summary,
        });
      }
    }
    return { query, totalHits: hits.length, hits };
  }

  async checkFreshness(request: KnowledgeFreshnessRequest): Promise<KnowledgeFreshnessResponse> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.freshness', request));
        if (res && Array.isArray(res.systems)) return res;
      } catch {
        // Fall through to sample fallback.
      }
    }
    const byId = new Map(SAMPLE_KNOWLEDGE_OVERVIEW.systems.map((s) => [s.systemId, s]));
    const items = request.systems.map((local) => {
      const latest = byId.get(local.systemId);
      if (!latest) {
        return {
          systemId: local.systemId,
          name: local.systemId,
          status: 'unknown',
          localVersion: local.version,
          latestVersion: null,
          latestSha256: null,
          sharePointUrl: null,
          detail: 'System is not registered in this Knowledge Base.',
        };
      }
      const isCurrent = local.version === latest.latestVersion;
      return {
        systemId: latest.systemId,
        name: latest.name,
        status: isCurrent ? 'current' : 'outdated',
        localVersion: local.version,
        latestVersion: latest.latestVersion,
        latestSha256: latest.latestSha256,
        sharePointUrl: latest.sharePointUrl ?? null,
        detail: isCurrent
          ? `Up to date at v${latest.latestVersion}.`
          : `Update available: local v${local.version} -> latest v${latest.latestVersion}.`,
      };
    });
    const outdatedCount = items.filter((i) => i.status === 'outdated').length;
    return { hasUpdates: outdatedCount > 0, outdatedCount, systems: items };
  }

  async createDraft(request: KnowledgeDraftRequest): Promise<KnowledgeDraftResponse> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.draft', request));
        if (res?.draftRef) return res;
      } catch {
        // Fall through to standalone draft object so DOJO_GATED_SAVE still exercises its flow.
      }
    }
    const id = `kb-local-draft-${Date.now()}`;
    return {
      draftRef: id,
      draftHash: `local-${request.systemId}-${request.version ?? '1.0.0'}`,
      kind: request.kind,
      resourceType: request.kind === 'intent' ? 'knowledge.intent' : 'knowledge.system',
      resourceId: `${request.systemId}@${request.version ?? '1.0.0'}`,
      action: request.kind === 'intent' ? 'create' : 'publish',
      title: request.title ?? `Publish ${request.name ?? request.systemId}`,
      summary: request.summary ?? 'Knowledge Base draft proposal.',
      previewMarkdown: request.bodyMarkdown ?? request.summary ?? '',
    };
  }

  async downloadBundle(
    workspaceName: string,
    systemIds: readonly string[],
    articleIds: readonly string[],
  ): Promise<{ fileName: string; fromLiveHost: boolean }> {
    if (this.wire === 'ipc' && this.invokeFn) {
      const synced = await this.invokeFn<{ targetDir: string; fileCount: number }>('knowledge_sync_workspace', {
        args: { workspaceName, systemIds, articleIds },
      });
      await this.invokeFn<void>('knowledge_open_folder', { targetDir: synced.targetDir }).catch(() => undefined);
      return { fileName: `${synced.targetDir} (${synced.fileCount} files synced)`, fromLiveHost: true };
    }

    if (this.liveHostAvailable) {
      const response = await fetch('api/modules/knowledge/bundles/download', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ workspaceName, systemIds, articleIds }),
      });
      if (response.ok) {
        const blob = await response.blob();
        const disposition = response.headers.get('content-disposition') ?? '';
        const match = /filename="?([^";]+)"?/i.exec(disposition);
        const fileName = match?.[1] ?? 'knowledge-workspace.zip';
        this.triggerBrowserDownload(blob, fileName);
        return { fileName, fromLiveHost: true };
      }
    }

    // Standalone preview fallback: produce a manifest download and mark sample systems as downloaded.
    for (const id of systemIds) {
      const sample = SAMPLE_SYSTEM_DETAILS[id];
      if (sample) this.fallbackDownloadedVersions.set(id, sample.current.version);
    }
    const manifestPayload = {
      schemaVersion: 1,
      workspaceName,
      generatedAt: new Date().toISOString(),
      systems: systemIds
        .map((id) => SAMPLE_SYSTEM_DETAILS[id]?.current)
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .map((s) => ({
          systemId: s.systemId,
          name: s.name,
          version: s.version,
          sha256: s.sha256,
          generatedAt: s.generatedAt,
          freshnessSlaDays: s.freshnessSlaDays,
        })),
    };
    const fileName = 'workspace-manifest.json';
    const blob = new Blob([JSON.stringify(manifestPayload, null, 2)], { type: 'application/json' });
    this.triggerBrowserDownload(blob, fileName);
    return { fileName, fromLiveHost: false };
  }

  async registerSource(request: KnowledgeRegisterSourceRequest): Promise<KnowledgeSystemSummary> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.registerSource', request));
        if (res?.systemId) return res;
      } catch {
        // Fall through to standalone local fallback.
      }
    }
    const created: KnowledgeSystemSummary = {
      systemId: request.systemId,
      name: request.name,
      owner: request.owner,
      domain: request.domain,
      summary: request.summary || `Registered via ${request.distribution.type}.`,
      latestVersion: request.version ?? '0.0.0',
      availableVersions: [request.version ?? '0.0.0'],
      latestSha256: `local-${request.systemId}`,
      generatedAt: new Date().toISOString(),
      freshnessSlaDays: 30,
      sharePointUrl: request.distribution.browseUrl ?? null,
      tags: [request.distribution.type],
      capabilityCount: 0,
      gapCount: 0,
      screenshotCount: 0,
      userDownloadedVersion: null,
      userDownloadedAt: null,
      updateAvailable: false,
      distribution: request.distribution,
    };
    this.fallbackRuntimeSystems.set(created.systemId, created);
    this.fallbackDistributions.set(created.systemId, request.distribution);
    return created;
  }

  async updateDistribution(
    systemId: string,
    distribution: KnowledgeDistributionConfig,
  ): Promise<KnowledgeDistributionConfig> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(
          this.transport.request('knowledge.updateDistribution', { systemId, ...distribution }),
        );
        if (res?.type) return res;
      } catch {
        // Fall through to standalone fallback.
      }
    }
    this.fallbackDistributions.set(systemId, distribution);
    return distribution;
  }

  async checkUpstream(systemId?: string): Promise<readonly KnowledgeUpstreamProbe[]> {
    if (this.liveHostAvailable !== false) {
      try {
        const res = await firstValueFrom(this.transport.request('knowledge.checkUpstream', { systemId }));
        if (Array.isArray(res)) return res;
      } catch {
        // Fall through to standalone fallback.
      }
    }
    const all = this.buildFallbackOverview().systems;
    const targets = systemId ? all.filter((s) => s.systemId === systemId) : all;
    return targets.map((sys) => {
      const dist = sys.distribution;
      return {
        systemId: sys.systemId,
        providerType: dist?.type ?? 'sharepoint-link',
        status: dist?.type === 'sharepoint-link' || !dist ? 'link-only' : 'up-to-date',
        localVersion: sys.latestVersion,
        upstreamVersion: sys.latestVersion,
        upstreamSha256: sys.latestSha256,
        publishedAt: sys.generatedAt,
        downloadUrl: null,
        browseUrl: dist?.browseUrl ?? sys.sharePointUrl ?? null,
        detail:
          dist?.type && dist.type !== 'sharepoint-link'
            ? `Standalone preview: configured for ${dist.type} (${dist.baseLocation}). Connect a live host or desktop sidecar to probe upstream.`
            : 'SharePoint / Teams uses download-and-link mode.',
      };
    });
  }

  async pullUpstream(systemId: string): Promise<KnowledgePullResult> {
    if (this.liveHostAvailable !== false) {
      const res = await firstValueFrom(this.transport.request('knowledge.pullUpstream', { systemId }));
      if (res?.systemId) return res;
    }
    return {
      systemId,
      providerType: this.fallbackDistributions.get(systemId)?.type ?? 'shared-folder',
      updated: false,
      version: '1.0.0',
      sha256: null,
      detail: 'Connect a live host or run the desktop package to pull verified upstream ZIP archives.',
    };
  }

  async launchAssistant(
    workspaceName: string,
    systemIds: readonly string[],
    articleIds: readonly string[],
  ): Promise<LaunchAssistantResult> {
    const settings = await this.settingsOps.load();
    if (this.wire === 'ipc' && this.invokeFn) {
      const synced = await this.invokeFn<{ targetDir: string; fileCount: number }>('knowledge_sync_workspace', {
        args: { workspaceName, systemIds, articleIds },
      });
      const launched = await this.invokeFn<{ assistantName: string; command: string; targetDir: string }>(
        'knowledge_launch_assistant',
        { targetDir: synced.targetDir, commandOverride: null },
      );
      return {
        assistantName: launched.assistantName,
        command: launched.command,
        targetDir: launched.targetDir,
        launchedDirectly: true,
      };
    }

    const dl = await this.downloadBundle(workspaceName, systemIds, articleIds);
    const cmdTemplate = settings.effectiveAssistantCommand || 'claude';
    const expanded = cmdTemplate.includes('{folder}')
      ? cmdTemplate.replaceAll('{folder}', dl.fileName)
      : `cd "${dl.fileName}" && ${cmdTemplate}`;
    return {
      assistantName: settings.effectiveAssistantName || 'Claude Code',
      command: expanded,
      targetDir: dl.fileName,
      launchedDirectly: false,
    };
  }

  screenshotUrl(systemId: string, file: string, previewDataUrl?: string): string {
    if (this.liveHostAvailable) {
      const name = file.split('/').pop() ?? file;
      const prefix = this.sidecarBaseUrl ? `${this.sidecarBaseUrl}/` : '';
      return `${prefix}api/modules/knowledge/systems/${encodeURIComponent(systemId)}/screenshots/${encodeURIComponent(name)}`;
    }
    return previewDataUrl ?? '';
  }

  private buildFallbackOverview(): KnowledgeOverviewResponse {
    const baseSystems = SAMPLE_KNOWLEDGE_OVERVIEW.systems.map((sys) => {
      const downloaded = this.fallbackDownloadedVersions.get(sys.systemId) ?? null;
      const updateAvailable = downloaded !== null && downloaded !== sys.latestVersion;
      const distribution =
        this.fallbackDistributions.get(sys.systemId) ??
        (sys.sharePointUrl
          ? { type: 'sharepoint-link', baseLocation: sys.sharePointUrl, browseUrl: sys.sharePointUrl }
          : null);
      return {
        ...sys,
        userDownloadedVersion: downloaded,
        updateAvailable,
        distribution,
      };
    });
    const extraSystems = [...this.fallbackRuntimeSystems.values()].filter(
      (extra) => !baseSystems.some((b) => b.systemId === extra.systemId),
    );
    const systems = [...baseSystems, ...extraSystems];
    const outdatedCount = systems.filter((s) => s.updateAvailable).length;
    return {
      ...SAMPLE_KNOWLEDGE_OVERVIEW,
      systems,
      workspaces: SAMPLE_KNOWLEDGE_OVERVIEW.workspaces.map((ws) => ({
        ...ws,
        outdatedSystemCount: ws.systemIds.filter((id) => systems.some((s) => s.systemId === id && s.updateAvailable))
          .length,
      })),
      outdatedSystemsForUser: outdatedCount,
    };
  }

  private triggerBrowserDownload(blob: Blob, fileName: string): void {
    if (typeof document === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
