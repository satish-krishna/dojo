import type { GateItem, GateItemStatus } from '../gate/gate.models';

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

/** One agent as the catalog API shows it: its status, the entry as admitted (null until then), and its pending change. */
export interface CatalogEntryView {
  readonly id: string;
  readonly status: CatalogStatus;
  readonly entry: CatalogEntry | null;
  readonly pending: CatalogPendingChange | null;
  readonly gateItemId: string | null;
  readonly gateStatus: GateItemStatus | null;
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
