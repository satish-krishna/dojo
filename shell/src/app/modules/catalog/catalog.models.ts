import type { GateEvidence, GateItem, GateItemStatus } from '../gate/gate.models';

/** Who answers for an agent. */
export interface CatalogOwner {
  readonly name: string;
  readonly contact: string | null;
}

/** The Claude Code plugin an agent ships as, when it ships as one. */
export interface CatalogPlugin {
  readonly source: string;
  readonly ref: string | null;
  readonly hash: string | null;
}

/** One skill the agent carries, pinned by ref and hash. */
export interface CatalogSkill {
  readonly name: string;
  readonly source: string;
  readonly ref: string | null;
  readonly hash: string | null;
}

/**
 * One MCP server the agent uses, described in the agent itself because two agents may use different tools from the same
 * server. `tools` is this agent's allowlist (null means every tool); `env` names variables, never their values.
 */
export interface CatalogMcpServer {
  readonly name: string;
  readonly transport: 'stdio' | 'http';
  readonly source: string;
  readonly ref: string | null;
  readonly hash: string | null;
  readonly tools: readonly string[] | null;
  readonly env: readonly string[] | null;
}

/** One agent in the catalog (`host/schemas/catalog-entry.schema.json`). */
export interface CatalogEntry {
  readonly schemaVersion: number;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly summary: string;
  readonly description: string | null;
  readonly owner: CatalogOwner;
  readonly skills: readonly CatalogSkill[] | null;
  readonly mcpServers: readonly CatalogMcpServer[] | null;
  readonly plugin: CatalogPlugin | null;
  readonly tags: readonly string[] | null;
}

export type CatalogAction = 'admit' | 'update' | 'retire';

/** Where an agent's admission stands, as its statechart records it (`docs/catalog.md`). */
export type CatalogStatus = 'unlisted' | 'proposed' | 'admitted' | 'change_pending' | 'retired';

/** The change an agent waits on. */
export interface CatalogPendingChange {
  readonly action: CatalogAction;
  readonly entry: CatalogEntry | null;
  readonly draftRef: string;
  readonly draftHash: string;
  readonly note: string | null;
  readonly proposedBy: string;
  readonly proposedAt: string;
}

/**
 * One change copied into the catalog from its upstream, without a Gate item: where it came from (source, pinned
 * revision, the file's link and sha256) and the upstream's own evidence for that version.
 */
export interface CatalogUpstreamPull {
  readonly action: CatalogAction;
  readonly version: string | null;
  readonly source: string;
  readonly revision: string;
  readonly uri: string | null;
  readonly hash: string;
  readonly evidence: readonly GateEvidence[] | null;
  readonly pulledBy: string;
  readonly pulledAt: string;
}

/**
 * One agent as the catalog API shows it: its status, the entry as admitted (null until then), its pending change, and
 * the changes pulled into it from the upstream, oldest first.
 */
export interface CatalogEntryView {
  readonly id: string;
  readonly status: CatalogStatus;
  readonly entry: CatalogEntry | null;
  readonly pending: CatalogPendingChange | null;
  readonly gateItemId: string | null;
  readonly gateStatus: GateItemStatus | null;
  readonly pulls?: readonly CatalogUpstreamPull[] | null;
}

/** `GET /api/catalog/entries`: whether the host has a catalog folder, why not, and every agent it knows. */
export interface CatalogListResponse {
  readonly available: boolean;
  readonly reason: string | null;
  readonly entries: readonly CatalogEntryView[];
}

/** What a proposal returns: the agent's new view and the Gate item now waiting for the person. */
export interface CatalogProposalOutcome {
  readonly entry: CatalogEntryView;
  readonly gateItem: GateItem;
}

/** The engine entity id of an agent's admission statechart, which its Gate items name as their parent. */
export function catalogParentId(agentId: string): string {
  return `dojo-catalog-${agentId}`;
}

/** The entry to describe an agent by: the admitted one, else the one it waits on. */
export function displayedEntry(view: CatalogEntryView): CatalogEntry | null {
  return view.entry ?? view.pending?.entry ?? null;
}

/** Where the catalog's upstream lives (`upstream.json` in the catalog folder); `tokenEnv` names a variable, never a token. */
export interface CatalogUpstreamConfig {
  readonly type: 'folder' | 'github';
  readonly path: string | null;
  readonly repository: string | null;
  readonly ref: string | null;
  readonly directory: string | null;
  readonly tokenEnv: string | null;
}

/** One difference between the upstream and this catalog, or why it waits. */
export interface CatalogUpstreamChange {
  readonly id: string;
  readonly action: CatalogAction;
  readonly name: string | null;
  readonly localVersion: string | null;
  readonly upstreamVersion: string | null;
  readonly blocked: string | null;
}

/** What a check of the upstream found. `config` is null while the catalog has no upstream. */
export interface CatalogUpstreamCheck {
  readonly config: CatalogUpstreamConfig | null;
  readonly source: string | null;
  readonly revision: string | null;
  readonly changes: readonly CatalogUpstreamChange[];
  readonly problems: readonly string[];
}

/** What a pull copied into the catalog, and what it left with why. */
export interface CatalogUpstreamPullResult {
  readonly source: string;
  readonly revision: string;
  readonly applied: readonly { id: string; action: CatalogAction; version: string | null }[];
  readonly skipped: readonly CatalogUpstreamChange[];
  readonly problems: readonly string[];
}
