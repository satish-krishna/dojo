/**
 * The operation registry: the single source of truth for every request and response crossing the transport seam,
 * carried over from jig. Both wires key off this map, so TypeScript forces parity between HTTP and IPC.
 *
 * The shell's first operations read the deployment's configuration. Their responses are `unknown` on purpose: a bundle
 * is written by whoever deploys the shell, not generated from an API, so it is validated against the zod schemas in
 * `brand/brand.schema.ts` on arrival rather than trusted as a typed DTO. `deployment` is null for the active
 * deployment and a folder name under `deployments/` for a preview.
 *
 * @capability contracts.operation-registry
 * @intent One typed map of operations so HTTP and IPC cannot disagree about a shape.
 * @reuse Add an operation here first, then its ROUTES and COMMANDS entry in registry.ts.
 */
import type { DojoGateProposal, DojoGateSubmissionResult, DojoUser } from '@satish-krishna/dojo-shell-contract';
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
  KnowledgeSearchResponse,
  KnowledgeSystemDetailResponse,
  KnowledgeSystemSummary,
  KnowledgeUpstreamProbe,
} from '../modules/knowledge/knowledge.models';
import type { GateDecideRequest, GateItem } from '../modules/gate/gate.models';
import type {
  CatalogEntryView,
  CatalogListResponse,
  CatalogProposalOutcome,
  CatalogUpstreamCheck,
  CatalogUpstreamConfig,
  CatalogUpstreamPullResult,
} from '../modules/catalog/catalog.models';
import type { CatalogProposalRequest } from '../modules/catalog/catalog-proposal';
import type {
  CatalogEntry,
  HoshinAction,
  HoshinChangeView,
  HoshinCheck,
  HoshinDiff,
  HoshinKnowledge,
  HoshinReadiness,
  HoshinRepoView,
  HoshinRunRequest,
  KataChangesBackend,
  KataRunInfo,
  KataRunnerBackend,
  RunSpec,
} from '@satish-krishna/kata-runner';

/** Kata 4.9.0 Jira backend port derived from `KataChangesBackend['jira']`. */
export type KataJiraBackendPort = NonNullable<KataChangesBackend['jira']>;
export type JiraSettings = Awaited<ReturnType<NonNullable<KataJiraBackendPort['settings']>>>;
export type JiraStatus = Awaited<ReturnType<KataJiraBackendPort['status']>>;
export type JiraTicket = Awaited<ReturnType<KataJiraBackendPort['ticket']>>;
export type JiraTransition = Awaited<ReturnType<KataJiraBackendPort['transitions']>>[number];

/** One Git repository cloned under `<dataDir>/repos/<id>/` for Hoshin SDLC changes. */
export interface ClonedRepository {
  readonly id: string;
  readonly name: string;
  readonly remoteUrl: string;
  readonly branch: string | null;
  readonly head: string | null;
  readonly path: string;
  readonly clonedAt: string;
}

/** Request to clone a user-supplied Git URL into `<dataDir>/repos/`. */
export interface CloneRepositoryRequest {
  readonly url: string;
  readonly name?: string | null;
  readonly branch?: string | null;
  readonly tokenEnv?: string | null;
}

/** What a run of a spec would start with (`kata preview`), as the run screen's preview reads it. */
export type KataRunPreview = Awaited<ReturnType<KataRunnerBackend['preview']>>;

export interface Operations {
  'deployment.brand': { req: { deployment: string | null }; res: unknown };
  'deployment.modules': { req: { deployment: string | null }; res: unknown };
  'auth.me': { req: undefined; res: DojoUser | null };
  'gate.submit': { req: DojoGateProposal; res: DojoGateSubmissionResult };
  'gate.list': { req: undefined; res: readonly GateItem[] };
  'gate.get': { req: { gateItemId: string }; res: GateItem };
  'gate.decide': { req: GateDecideRequest; res: GateItem };
  'gate.retryEffect': { req: { gateItemId: string }; res: GateItem };
  'catalog.list': { req: undefined; res: CatalogListResponse };
  'catalog.get': { req: { entryId: string }; res: CatalogEntryView };
  'catalog.history': { req: { parentId: string }; res: readonly GateItem[] };
  'catalog.propose': { req: CatalogProposalRequest; res: CatalogProposalOutcome };
  'catalog.upstream': { req: undefined; res: { config: CatalogUpstreamConfig | null } };
  'catalog.saveUpstream': { req: CatalogUpstreamConfig; res: CatalogUpstreamConfig };
  'catalog.checkUpstream': { req: undefined; res: CatalogUpstreamCheck };
  'catalog.pullUpstream': { req: undefined; res: CatalogUpstreamPullResult };
  'knowledge.overview': { req: undefined; res: KnowledgeOverviewResponse };
  'knowledge.system': { req: { systemId: string; version?: string }; res: KnowledgeSystemDetailResponse };
  'knowledge.diff': { req: { systemId: string; from?: string; to?: string }; res: KnowledgeDiffResponse };
  'knowledge.search': { req: { query: string; systems?: readonly string[] }; res: KnowledgeSearchResponse };
  'knowledge.freshness': { req: KnowledgeFreshnessRequest; res: KnowledgeFreshnessResponse };
  'knowledge.draft': { req: KnowledgeDraftRequest; res: KnowledgeDraftResponse };
  'knowledge.registerSource': { req: KnowledgeRegisterSourceRequest; res: KnowledgeSystemSummary };
  'knowledge.updateDistribution': {
    req: KnowledgeDistributionConfig & { readonly systemId: string };
    res: KnowledgeDistributionConfig;
  };
  'knowledge.checkUpstream': { req: { systemId?: string }; res: readonly KnowledgeUpstreamProbe[] };
  'knowledge.pullUpstream': { req: { systemId: string }; res: KnowledgePullResult };
  'agentRuns.list': { req: undefined; res: readonly KataRunInfo[] };
  'agentRuns.catalog': { req: { workdir: string }; res: readonly CatalogEntry[] };
  'agentRuns.validate': { req: RunSpec; res: readonly string[] };
  'agentRuns.preview': { req: RunSpec; res: KataRunPreview };
  'agentRuns.start': { req: RunSpec; res: KataRunInfo };
  'agentRuns.answer': { req: { runId: string; askId: string; answers: readonly (readonly string[])[] }; res: null };
  'agentRuns.decide': { req: { runId: string; permissionId: string; allow: boolean; message: string | null }; res: null };
  'agentRuns.say': { req: { runId: string; messageId: string; text: string }; res: null };
  'agentRuns.cancel': { req: { runId: string }; res: null };
  /** Cloned Git repositories in `<dataDir>/repos/` worked in Hoshin SDLC mode. */
  'repoChanges.listRepos': { req: undefined; res: readonly ClonedRepository[] };
  'repoChanges.cloneRepo': { req: CloneRepositoryRequest; res: ClonedRepository };
  'repoChanges.ready': { req: { repoId: string }; res: HoshinReadiness };
  'repoChanges.repo': { req: { repoId: string }; res: HoshinRepoView };
  'repoChanges.show': { req: { repoId: string; system: string; change: string }; res: HoshinChangeView };
  'repoChanges.context': { req: { repoId: string }; res: readonly HoshinKnowledge[] };
  'repoChanges.diff': { req: { repoId: string; system: string; change: string }; res: HoshinDiff };
  'repoChanges.set': {
    req: { repoId: string; system: string; change: string; action: HoshinAction };
    res: HoshinChangeView;
  };
  'repoChanges.delete': { req: { repoId: string; system: string; change: string }; res: HoshinRepoView };
  'repoChanges.check': { req: { repoId: string; system: string; change: string }; res: readonly HoshinCheck[] };
  'repoChanges.runSpec': { req: { repoId: string; request: HoshinRunRequest }; res: RunSpec };
  'repoChanges.jiraSettings': { req: undefined; res: JiraSettings };
  'repoChanges.jiraSaveSettings': { req: JiraSettings; res: JiraSettings };
  'repoChanges.jiraSaveToken': {
    req: { host: string; token: string };
    res: { readonly host: string; readonly saved: boolean };
  };
  'repoChanges.jiraStatus': { req: { repoId: string }; res: JiraStatus };
  'repoChanges.jiraTicket': { req: { repoId: string; system: string; key: string }; res: JiraTicket };
  'repoChanges.jiraTransitions': {
    req: { repoId: string; system: string; key: string };
    res: readonly JiraTransition[];
  };
  'repoChanges.jiraMove': {
    req: { repoId: string; system: string; key: string; transition: string };
    res: JiraTicket;
  };
  'repoChanges.jiraSaveSite': {
    req: { repoId: string; system: string; host: string; project: string | null };
    res: JiraStatus;
  };
  'repoChanges.jiraWhoami': { req: { repoId: string; system: string }; res: string };
}

export type OperationName = keyof Operations;
export type Req<K extends OperationName> = Operations[K]['req'];
export type Res<K extends OperationName> = Operations[K]['res'];
