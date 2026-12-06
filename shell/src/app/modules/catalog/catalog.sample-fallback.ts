import type { GateItem, GateItemStatus } from '../gate/gate.models';
import {
  type CatalogUpstreamChange,
  type CatalogUpstreamCheck,
  type CatalogUpstreamConfig,
  type CatalogAction,
  type CatalogEntry,
  type CatalogEntryView,
  catalogParentId,
} from './catalog.models';

/**
 * Clearly marked fictional sample agents and their Gate history, used ONLY when the shell runs standalone without the
 * `.NET` Dojo host (static previews and the boot, interaction and responsive gates). They describe a generic customer
 * support desk and carry no real data. Every name, source and identifier here is made up.
 */
const OWNER = { name: 'Support desk owner (sample)', contact: null };

const REPLY_DRAFTER: CatalogEntry = {
  schemaVersion: 1,
  id: 'reply-drafter',
  name: 'Reply drafter (sample)',
  version: '1.0.0',
  summary:
    'Sample fixture: drafts replies to customer support requests from the knowledge base, for a person to approve before they are sent.',
  description: null,
  owner: OWNER,
  skills: [
    {
      name: 'draft-reply',
      source: 'sample-repo/skills/draft-reply',
      ref: 'v1.0.0',
      hash: 'sha256:sample-draft-reply',
    },
    {
      name: 'cite-knowledge',
      source: 'sample-repo/skills/cite-knowledge',
      ref: 'v1.0.0',
      hash: 'sha256:sample-cite-knowledge',
    },
  ],
  mcpServers: [
    {
      name: 'knowledge-reader',
      transport: 'stdio',
      source: 'sample-repo/mcp/knowledge-reader',
      ref: 'v1.0.0',
      hash: 'sha256:sample-knowledge-reader',
      tools: ['search', 'read_article'],
      env: null,
    },
    {
      name: 'tickets',
      transport: 'http',
      source: 'https://mcp.example.com/sample-tickets',
      ref: null,
      hash: null,
      tools: ['get_request'],
      env: ['SAMPLE_TICKETS_TOKEN'],
    },
  ],
  plugin: null,
  tags: ['sample', 'support'],
};

const TRIAGER_V1: CatalogEntry = {
  schemaVersion: 1,
  id: 'request-triager',
  name: 'Request triager (sample)',
  version: '1.1.0',
  summary:
    'Sample fixture: sorts new support requests by topic and urgency and routes them to the right queue.',
  description:
    'Sample fixture: reads each new request, tags it with a topic and an urgency, and moves it to a queue. It never replies to the customer.',
  owner: OWNER,
  skills: [
    {
      name: 'triage-request',
      source: 'sample-repo/skills/triage-request',
      ref: 'v1.1.0',
      hash: 'sha256:sample-triage',
    },
  ],
  mcpServers: [
    {
      name: 'tickets',
      transport: 'http',
      source: 'https://mcp.example.com/sample-tickets',
      ref: null,
      hash: null,
      tools: ['get_request', 'set_queue', 'add_tag'],
      env: ['SAMPLE_TICKETS_TOKEN'],
    },
  ],
  plugin: {
    source: 'sample-marketplace/request-triager',
    ref: 'v1.1.0',
    hash: 'sha256:sample-triager-plugin',
  },
  tags: ['sample', 'support', 'routing'],
};

const TRIAGER_V2: CatalogEntry = {
  ...TRIAGER_V1,
  version: '1.2.0',
  skills: [
    ...(TRIAGER_V1.skills ?? []),
    {
      name: 'spot-duplicates',
      source: 'sample-repo/skills/spot-duplicates',
      ref: 'v1.0.0',
      hash: 'sha256:sample-dupes',
    },
  ],
  mcpServers: [
    {
      name: 'tickets',
      transport: 'http',
      source: 'https://mcp.example.com/sample-tickets',
      ref: null,
      hash: null,
      tools: ['get_request', 'set_queue', 'add_tag', 'search_requests'],
      env: ['SAMPLE_TICKETS_TOKEN'],
    },
  ],
  plugin: {
    source: 'sample-marketplace/request-triager',
    ref: 'v1.2.0',
    hash: 'sha256:sample-triager-plugin-2',
  },
};

const ORDER_LOOKUP: CatalogEntry = {
  schemaVersion: 1,
  id: 'order-lookup',
  name: 'Order lookup (sample)',
  version: '0.1.0',
  summary: 'Sample fixture: answers "where is my order" requests from the order system, read only.',
  description: null,
  owner: OWNER,
  skills: null,
  mcpServers: [
    {
      name: 'orders',
      transport: 'stdio',
      source: 'sample-repo/mcp/orders',
      ref: 'v0.3.0',
      hash: 'sha256:sample-orders',
      tools: ['find_order', 'track_parcel'],
      env: ['SAMPLE_ORDERS_URL', 'SAMPLE_ORDERS_KEY'],
    },
  ],
  plugin: null,
  tags: ['sample', 'orders'],
};

const SURVEY_SUMMARISER: CatalogEntry = {
  schemaVersion: 1,
  id: 'survey-summariser',
  name: 'Survey summariser (sample)',
  version: '2.0.1',
  summary:
    'Sample fixture: summarised weekly satisfaction survey comments. Retired when the survey stopped.',
  description: null,
  owner: OWNER,
  skills: [
    {
      name: 'summarise-comments',
      source: 'sample-repo/skills/summarise-comments',
      ref: 'v2.0.1',
      hash: null,
    },
  ],
  mcpServers: null,
  plugin: null,
  tags: ['sample', 'reporting'],
};

export const SAMPLE_CATALOG_ENTRIES: readonly CatalogEntryView[] = [
  {
    id: 'order-lookup',
    status: 'proposed',
    entry: null,
    pending: {
      action: 'admit',
      entry: ORDER_LOOKUP,
      draftRef: 'catalog:order-lookup:1',
      draftHash: 'sample-hash-order-lookup-1',
      note: 'Sample fixture: first version, read only.',
      proposedBy: 'Agent builder (sample agent)',
      proposedAt: '2026-12-05T15:10:00Z',
    },
    gateItemId: 'sample-catalog-5',
    gateStatus: 'awaiting_approval',
  },
  {
    id: 'reply-drafter',
    status: 'admitted',
    entry: REPLY_DRAFTER,
    pending: null,
    gateItemId: 'sample-catalog-1',
    gateStatus: 'applied',
  },
  {
    id: 'request-triager',
    status: 'change_pending',
    entry: TRIAGER_V1,
    pending: {
      action: 'update',
      entry: TRIAGER_V2,
      draftRef: 'catalog:request-triager:3',
      draftHash: 'sample-hash-triager-3',
      note: 'Sample fixture: adds duplicate spotting and the search tool it needs.',
      proposedBy: 'Agent builder (sample agent)',
      proposedAt: '2026-12-06T08:20:00Z',
    },
    gateItemId: 'sample-catalog-7',
    gateStatus: 'awaiting_approval',
  },
  {
    id: 'survey-summariser',
    status: 'retired',
    entry: SURVEY_SUMMARISER,
    pending: null,
    gateItemId: 'sample-catalog-6',
    gateStatus: 'applied',
  },
];

const AGENT = { subject: 'sample-agent:agent-builder', name: 'Agent builder (sample agent)' };
const PERSON = { subject: 'sample-user:riley', name: 'Riley Chen (sample)' };

function catalogItem(
  gateItemId: string,
  agentId: string,
  action: CatalogAction,
  title: string,
  status: GateItemStatus,
  submittedAt: string,
  decidedAt: string | null,
  comment: string | null = null,
): GateItem {
  const decided = decidedAt !== null;
  const events = [
    { event: 'submitted', actor: AGENT, at: submittedAt, detail: null },
    ...(decided
      ? [
          {
            event: status === 'applied' ? 'approved' : status,
            actor: PERSON,
            at: decidedAt,
            detail: comment,
          },
        ]
      : []),
    ...(status === 'applied'
      ? [
          {
            event: 'effect_executed',
            actor: { subject: 'system:gate-dispatcher', name: 'Gate dispatcher (sample)' },
            at: decidedAt ?? submittedAt,
            detail: 'in-process:catalog',
          },
        ]
      : []),
  ];
  return {
    gateItemId,
    proposal: {
      moduleId: 'catalog',
      resourceType: 'agent',
      resourceId: agentId,
      action: action === 'admit' ? 'create' : action === 'retire' ? 'delete' : 'update',
      title,
      summary: `Sample fixture: ${title}.`,
      draftRef: `catalog:${agentId}:${gateItemId}`,
      draftHash: `sample-hash-${gateItemId}`,
      preview: { format: 'markdown', content: `Sample fixture: ${title}.` },
      contextRefs: null,
      workflowId: null,
      idempotencyKey: `sample-${gateItemId}`,
      evidence: null,
      parentId: catalogParentId(agentId),
    },
    submittedBySubject: AGENT.subject,
    submittedByName: AGENT.name,
    submittedAt,
    status,
    decidedBySubject: decided ? PERSON.subject : null,
    decidedByName: decided ? PERSON.name : null,
    decidedAt,
    decisionComment: comment,
    effectDispatched: status === 'applied',
    auditTrail: events.map((entry, index) => ({
      auditId: `${gateItemId}-${index}`,
      gateItemId,
      event: entry.event,
      actorSubject: entry.actor.subject,
      actorName: entry.actor.name,
      timestamp: entry.at,
      detail: entry.detail,
    })),
  };
}

/** Sample Gate items filed under the sample agents, newest first, as `GET /api/gate/submissions?parentId=` returns them. */
export const SAMPLE_CATALOG_HISTORY: readonly GateItem[] = [
  catalogItem(
    'sample-catalog-7',
    'request-triager',
    'update',
    "Update agent 'Request triager (sample)' to 1.2.0",
    'awaiting_approval',
    '2026-12-06T08:20:00Z',
    null,
  ),
  catalogItem(
    'sample-catalog-6',
    'survey-summariser',
    'retire',
    "Retire agent 'Survey summariser (sample)' from the catalog",
    'applied',
    '2026-12-05T16:00:00Z',
    '2026-12-05T16:30:00Z',
  ),
  catalogItem(
    'sample-catalog-5',
    'order-lookup',
    'admit',
    "Admit agent 'Order lookup (sample)' to the catalog",
    'awaiting_approval',
    '2026-12-05T15:10:00Z',
    null,
  ),
  catalogItem(
    'sample-catalog-4',
    'request-triager',
    'update',
    "Update agent 'Request triager (sample)' to 1.1.0",
    'applied',
    '2026-12-04T11:00:00Z',
    '2026-12-04T13:45:00Z',
  ),
  catalogItem(
    'sample-catalog-3',
    'request-triager',
    'update',
    "Update agent 'Request triager (sample)' to 1.1.0",
    'rejected',
    '2026-12-03T14:00:00Z',
    '2026-12-03T15:20:00Z',
    'Sample fixture: the tickets allowlist adds close_request, which this agent must never call.',
  ),
  catalogItem(
    'sample-catalog-2',
    'request-triager',
    'admit',
    "Admit agent 'Request triager (sample)' to the catalog",
    'applied',
    '2026-12-03T09:00:00Z',
    '2026-12-03T10:15:00Z',
  ),
  catalogItem(
    'sample-catalog-1',
    'reply-drafter',
    'admit',
    "Admit agent 'Reply drafter (sample)' to the catalog",
    'applied',
    '2026-12-02T09:00:00Z',
    '2026-12-02T09:40:00Z',
  ),
];

/** A sample upstream: a made-up GitHub repository. */
export const SAMPLE_UPSTREAM_CONFIG: CatalogUpstreamConfig = {
  type: 'github',
  path: null,
  repository: 'sample-org/sample-agent-catalog',
  ref: 'main',
  directory: null,
  tokenEnv: null,
};

const FAQ_FINDER: CatalogEntry = {
  schemaVersion: 1,
  id: 'faq-finder',
  name: 'FAQ finder (sample)',
  version: '1.0.0',
  summary:
    'Sample fixture: finds the help article that answers a request, for the reply drafter to cite.',
  description: null,
  owner: OWNER,
  skills: [
    { name: 'find-article', source: 'sample-repo/skills/find-article', ref: 'v1.0.0', hash: null },
  ],
  mcpServers: [
    {
      name: 'knowledge-reader',
      transport: 'stdio',
      source: 'sample-repo/mcp/knowledge-reader',
      ref: 'v1.0.0',
      hash: 'sha256:sample-knowledge-reader',
      tools: ['search'],
      env: null,
    },
  ],
  plugin: null,
  tags: ['sample', 'support'],
};

/** The agents the sample upstream lists. */
const SAMPLE_UPSTREAM_ENTRIES: readonly CatalogEntry[] = [
  FAQ_FINDER,
  {
    ...REPLY_DRAFTER,
    version: '1.1.0',
    mcpServers: (REPLY_DRAFTER.mcpServers ?? []).map((server) =>
      server.name === 'tickets' ? { ...server, tools: ['get_request', 'list_replies'] } : server,
    ),
  },
  { ...TRIAGER_V2, version: '1.3.0' },
];

/** What the sample upstream differs by, worked out against the sample catalog as it stands. */
export function sampleUpstreamCheck(
  config: CatalogUpstreamConfig | null,
  catalog: readonly CatalogEntryView[],
): CatalogUpstreamCheck & { readonly entries: Readonly<Record<string, CatalogEntry>> } {
  if (!config)
    return { config: null, source: null, revision: null, changes: [], problems: [], entries: {} };
  const changes: CatalogUpstreamChange[] = [];
  for (const upstream of SAMPLE_UPSTREAM_ENTRIES) {
    const local = catalog.find((view) => view.id === upstream.id);
    const base = {
      id: upstream.id,
      name: upstream.name,
      localVersion: local?.entry?.version ?? null,
      upstreamVersion: upstream.version,
    };
    if (local?.pending) {
      const action = local.status === 'change_pending' ? 'update' : 'admit';
      if (local.pending.entry?.version !== upstream.version)
        changes.push({
          ...base,
          action,
          blocked: `Agent '${upstream.id}' already waits on a change; decide that one first.`,
        });
    } else if (!local || local.status === 'retired' || local.status === 'unlisted') {
      changes.push({ ...base, action: 'admit', blocked: null });
    } else if (local.entry?.version !== upstream.version) {
      changes.push({ ...base, action: 'update', blocked: null });
    }
  }
  return {
    config,
    source: `github:${config.repository ?? ''}@${config.ref ?? 'main'}`,
    revision: '5a3c9e1d2b7f',
    changes,
    problems: [
      'entries/draft-agent.json: Sample fixture: an agent is made of at least one skill or MCP server.',
    ],
    entries: Object.fromEntries(SAMPLE_UPSTREAM_ENTRIES.map((entry) => [entry.id, entry])),
  };
}
