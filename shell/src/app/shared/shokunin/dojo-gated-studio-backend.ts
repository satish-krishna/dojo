import { createShokuninClient } from '@satish-krishna/shokunin-client';
import {
  HttpStudioBackend,
  type ChildSummaryModel,
  type CommandReceiptModel,
  type DefinitionDetailModel,
  type DefinitionSummaryModel,
  type DiscoveryCapabilitiesModel,
  type DiscoveryStepModel,
  type DiscoveryWorkflowModel,
  type EntityRecordModel,
  type EntityTransitionModel,
  type StudioBackend,
  type WorkflowRunModel,
} from '@satish-krishna/shokunin-studio';
import type { DojoGateProposal, DojoGatedSavePort } from '@satish-krishna/dojo-shell-contract';

export const GATED_SAVE_QUEUED_MARKER = '__dojo_gated_save_queued__';

export class DojoGatedSaveQueuedError extends Error {
  constructor(
    readonly gateItemId: string,
    readonly gateTerm: string,
  ) {
    super(`${GATED_SAVE_QUEUED_MARKER}:${gateItemId}:Submitted to ${gateTerm} (${gateItemId}) for human approval.`);
    this.name = 'DojoGatedSaveQueuedError';
  }
}

interface WorkflowDraftResponse {
  readonly draftRef: string;
  readonly draftHash: string;
  readonly operation: string;
  readonly definitionId: string;
  readonly kind: string;
  readonly version: number | null;
  readonly resourceType: string;
  readonly action: DojoGateProposal['action'];
  readonly title: string;
  readonly summary: string;
  readonly preview: DojoGateProposal['preview'];
}

export interface DojoStudioBackendOptions {
  readonly apiOrigin: () => string;
  readonly getAccessToken: () => Promise<string | undefined>;
  readonly gatedSave: DojoGatedSavePort;
  readonly gateTerm: () => string;
  readonly label?: string;
  /** Replaces the global `fetch`; the desktop passes one that goes through the desktop app as the person. */
  readonly fetch?: typeof fetch;
}

const DEFAULT_CAPABILITIES: DiscoveryCapabilitiesModel = {
  expressionLanguages: { default: 'jsonpath', supported: ['jsonpath', 'jmespath'] },
  statechart: {
    guardLanguage: 'jmespath',
    reservedEventPrefix: 'activity.',
    systemEvents: [
      { event: 'activity.failed', description: 'Emitted when a state activity workflow faults.' },
      { event: 'activity.settled', description: 'Emitted when a state activity finishes without an explicit event.' },
      { event: 'child.changed', description: 'Emitted to a parent entity when a direct child changes state.' },
    ],
  },
};

/**
 * Dojo adapter over Shokunin Studio's `HttpStudioBackend`.
 *
 * - Reads, discovery, entity creation, and command submission flow through `Dojo.Host`'s
 *   `/api/modules/workflows/v1/*` BFF seam (or the active desktop sidecar loopback URL).
 * - Definition publish and deprecation mutations never write directly to Shokunin: they stage a
 *   content-hashed draft at `POST /api/workflows/drafts` and submit a proposal through `DOJO_GATED_SAVE`
 *   so a named human approves in the Gate inbox before the definition goes live.
 * - In host-offline static previews (for example browser CI gates without a live backend), read endpoints
 *   fall back to empty collections rather than throwing unhandled page errors.
 */
export class DojoGatedStudioBackend implements StudioBackend {
  readonly mode = 'live' as const;
  readonly label: string;

  private cachedOrigin = '';
  private cachedHttp: HttpStudioBackend | null = null;
  private hostReachable: boolean | null = null;

  constructor(private readonly options: DojoStudioBackendOptions) {
    this.label = options.label ?? 'Workflow Engine';
  }

  private httpBackend(): HttpStudioBackend {
    const origin = this.options.apiOrigin().trim().replace(/\/+$/, '');
    if (!this.cachedHttp || this.cachedOrigin !== origin) {
      this.cachedOrigin = origin;
      const client = createShokuninClient({
        baseUrl: `${origin}/api/modules/workflows`,
        getAccessToken: () => this.options.getAccessToken(),
        fetch: (input, init) => {
          const send = this.options.fetch ?? globalThis.fetch;
          if (init && init.body === undefined && init.headers) {
            const headers = new Headers(init.headers);
            headers.delete('Content-Type');
            return send(input, { ...init, headers });
          }
          return send(input, init);
        },
      });
      this.cachedHttp = new HttpStudioBackend(client, this.label);
    }
    return this.cachedHttp;
  }

  private async safeRead<T>(call: () => Promise<T>, fallback: T): Promise<T> {
    try {
      const value = await call();
      this.hostReachable = true;
      return value;
    } catch (error) {
      if (this.hostReachable !== true && isHostUnavailableError(error)) {
        this.hostReachable = false;
        return fallback;
      }
      throw error;
    }
  }

  getCapabilities(): Promise<DiscoveryCapabilitiesModel> {
    return this.safeRead(() => this.httpBackend().getCapabilities(), DEFAULT_CAPABILITIES);
  }

  listDiscoverySteps(): Promise<DiscoveryStepModel[]> {
    return this.safeRead(() => this.httpBackend().listDiscoverySteps(), []);
  }

  listDiscoveryWorkflows(): Promise<DiscoveryWorkflowModel[]> {
    return this.safeRead(() => this.httpBackend().listDiscoveryWorkflows(), []);
  }

  listDefinitions(query?: {
    type?: 'statechart' | 'workflow';
    includeDeprecated?: boolean;
    name?: string;
  }): Promise<DefinitionSummaryModel[]> {
    return this.safeRead(() => this.httpBackend().listDefinitions(query), []);
  }

  getLatestDefinition(id: string): Promise<DefinitionDetailModel> {
    return this.httpBackend().getLatestDefinition(id);
  }

  getDefinitionVersion(id: string, version: number): Promise<DefinitionDetailModel> {
    return this.httpBackend().getDefinitionVersion(id, version);
  }

  async publishDefinition(req: {
    id: string;
    kind: 'Statechart' | 'Workflow';
    text: string;
  }): Promise<{ definition: DefinitionDetailModel; created: boolean }> {
    const moduleId = req.kind === 'Statechart' ? 'statecharts' : 'workflows';
    const draft = await this.stageDraft({
      operation: 'publish',
      definitionId: req.id,
      kind: req.kind,
      text: req.text,
      version: null,
    });

    const submitted = await this.options.gatedSave.submit({
      moduleId,
      resourceType: draft.resourceType,
      resourceId: draft.definitionId,
      action: draft.action,
      title: draft.title,
      summary: draft.summary,
      draftRef: draft.draftRef,
      draftHash: draft.draftHash,
      preview: draft.preview,
      idempotencyKey: `wf-publish:${draft.draftRef}`,
    });

    throw new DojoGatedSaveQueuedError(submitted.gateItemId, this.options.gateTerm());
  }

  async deprecateDefinition(id: string, version: number): Promise<{ id: string; version: number; status: string }> {
    const draft = await this.stageDraft({
      operation: 'deprecate',
      definitionId: id,
      kind: 'Workflow',
      text: null,
      version,
    });

    const submitted = await this.options.gatedSave.submit({
      moduleId: 'workflows',
      resourceType: draft.resourceType,
      resourceId: draft.definitionId,
      action: draft.action,
      title: draft.title,
      summary: draft.summary,
      draftRef: draft.draftRef,
      draftHash: draft.draftHash,
      preview: draft.preview,
      idempotencyKey: `wf-deprecate:${draft.draftRef}`,
    });

    throw new DojoGatedSaveQueuedError(submitted.gateItemId, this.options.gateTerm());
  }

  listEntities(query?: {
    type?: string;
    state?: string;
    status?: string;
    parentId?: string;
    rootOnly?: boolean;
    filter?: string;
    sort?: string;
    order?: string;
  }): Promise<EntityRecordModel[]> {
    return this.safeRead(() => this.httpBackend().listEntities(query), []);
  }

  getEntity(id: string): Promise<EntityRecordModel> {
    return this.httpBackend().getEntity(id);
  }

  createEntity(req: {
    id: string;
    definitionId: string;
    version?: number;
    parentId?: string | null;
    data: Record<string, unknown>;
  }): Promise<EntityRecordModel> {
    return this.httpBackend().createEntity(req);
  }

  getEntityTransitions(id: string): Promise<EntityTransitionModel[]> {
    return this.httpBackend().getEntityTransitions(id);
  }

  getEntityChildrenSummary(id: string): Promise<ChildSummaryModel> {
    return this.httpBackend().getEntityChildrenSummary(id);
  }

  submitCommand(
    entityId: string,
    req: { commandId: string; event: string; payload?: Record<string, unknown> },
  ): Promise<CommandReceiptModel> {
    return this.httpBackend().submitCommand(entityId, req);
  }

  getCommand(id: string): Promise<CommandReceiptModel> {
    return this.httpBackend().getCommand(id);
  }

  listTrackedCommands(): Promise<CommandReceiptModel[]> {
    return this.httpBackend().listTrackedCommands();
  }

  getInstanceStatus(id: string): Promise<WorkflowRunModel> {
    return this.httpBackend().getInstanceStatus(id);
  }

  listTrackedRuns(): Promise<WorkflowRunModel[]> {
    return this.httpBackend().listTrackedRuns();
  }

  private async stageDraft(payload: {
    operation: 'publish' | 'deprecate';
    definitionId: string;
    kind: 'Statechart' | 'Workflow';
    text: string | null;
    version: number | null;
  }): Promise<WorkflowDraftResponse> {
    const origin = this.options.apiOrigin().trim().replace(/\/+$/, '');
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const token = await this.options.getAccessToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const send = this.options.fetch ?? globalThis.fetch;
    const response = await send(`${origin}/api/workflows/drafts`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      let detail = `Failed to stage draft (HTTP ${response.status})`;
      try {
        const body = (await response.json()) as { title?: string; detail?: string };
        detail = body.title ?? body.detail ?? detail;
      } catch {
        // Use HTTP status fallback.
      }
      throw new Error(detail);
    }

    return (await response.json()) as WorkflowDraftResponse;
  }
}

function isHostUnavailableError(error: unknown): boolean {
  if (typeof error === 'object' && error !== null) {
    const record = error as { status?: unknown; payload?: unknown; message?: unknown };
    if (record.status === 'unknown' || record.status === 404 || record.status === 502 || record.status === 503) {
      return true;
    }
    const nested =
      typeof record.payload === 'string'
        ? record.payload
        : typeof record.message === 'string'
          ? record.message
          : '';
    if (/Failed to fetch|NetworkError|Network error|Load failed|HTTP 404|404|Unexpected token|JSON/i.test(nested)) {
      return true;
    }
  }
  const msg = error instanceof Error ? error.message : String(error);
  return /Failed to fetch|NetworkError|Network error|Load failed|HTTP 404|404|Unexpected token|JSON/i.test(msg);
}
