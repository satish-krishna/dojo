import type { OperationName, Req } from './operations';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** How one operation maps onto an HTTP request. `path` is typed to that operation's request. */
export interface HttpRoute<K extends OperationName> {
  method: HttpMethod;
  path: (req: Req<K>) => string;
  hasBody: boolean;
}

/** The folder a deployment's files are served from: the active one, or a preview under `deployments/`. */
export function deploymentFolder(deployment: string | null): string {
  return deployment ? `deployments/${deployment}/` : 'deployment/';
}

/** The changes API of one cloned repository under `<dataDir>/repos/<repoId>/`. */
function repoChanges(repoId: string): string {
  return `api/modules/changes/repos/${encodeURIComponent(repoId)}`;
}

/**
 * HTTP and IPC descriptors for every operation, carried over from jig. The mapped types force every OperationName to
 * appear in both maps, so an operation added to the registry cannot be forgotten on either wire. HTTP paths are
 * relative to the page's base href, so the same build works behind any host path.
 *
 * @capability contracts.transport-registry
 * @intent Compiler-enforced parity: every operation has both an HTTP route and an IPC command.
 * @reuse Add the operation to Operations, then its ROUTES and COMMANDS entry; omissions fail the build.
 */
export const ROUTES: { [K in OperationName]: HttpRoute<K> } = {
  'deployment.brand': { method: 'GET', path: (req) => `${deploymentFolder(req.deployment)}brand.json`, hasBody: false },
  'deployment.modules': {
    method: 'GET',
    path: (req) => `${deploymentFolder(req.deployment)}modules.json`,
    hasBody: false,
  },
  'auth.me': { method: 'GET', path: () => 'api/auth/me', hasBody: false },
  'gate.submit': { method: 'POST', path: () => 'api/gate/submissions', hasBody: true },
  'gate.list': { method: 'GET', path: () => 'api/gate/submissions', hasBody: false },
  'gate.get': {
    method: 'GET',
    path: (req) => `api/gate/submissions/${encodeURIComponent(req.gateItemId)}`,
    hasBody: false,
  },
  'gate.decide': {
    method: 'POST',
    path: (req) => `api/gate/submissions/${encodeURIComponent(req.gateItemId)}/decide`,
    hasBody: true,
  },
  'gate.retryEffect': {
    method: 'POST',
    path: (req) => `api/gate/submissions/${encodeURIComponent(req.gateItemId)}/retry-effect`,
    hasBody: false,
  },
  'catalog.list': { method: 'GET', path: () => 'api/catalog/entries', hasBody: false },
  'catalog.get': {
    method: 'GET',
    path: (req) => `api/catalog/entries/${encodeURIComponent(req.entryId)}`,
    hasBody: false,
  },
  'catalog.history': {
    method: 'GET',
    path: (req) => `api/gate/submissions?parentId=${encodeURIComponent(req.parentId)}`,
    hasBody: false,
  },
  'catalog.propose': {
    method: 'POST',
    path: (req) => `api/catalog/entries/${encodeURIComponent(req.entryId)}/proposals`,
    hasBody: true,
  },
  'catalog.upstream': { method: 'GET', path: () => 'api/catalog/upstream', hasBody: false },
  'catalog.saveUpstream': { method: 'PUT', path: () => 'api/catalog/upstream', hasBody: true },
  'catalog.checkUpstream': { method: 'POST', path: () => 'api/catalog/upstream/check', hasBody: false },
  'catalog.pullUpstream': { method: 'POST', path: () => 'api/catalog/upstream/pull', hasBody: false },
  'knowledge.overview': { method: 'GET', path: () => 'api/modules/knowledge/overview', hasBody: false },
  'knowledge.system': {
    method: 'GET',
    path: (req) =>
      `api/modules/knowledge/systems/${encodeURIComponent(req.systemId)}${req.version ? `?version=${encodeURIComponent(req.version)}` : ''}`,
    hasBody: false,
  },
  'knowledge.diff': {
    method: 'GET',
    path: (req) => {
      const qs = new URLSearchParams();
      if (req.from) qs.set('from', req.from);
      if (req.to) qs.set('to', req.to);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return `api/modules/knowledge/systems/${encodeURIComponent(req.systemId)}/diff${suffix}`;
    },
    hasBody: false,
  },
  'knowledge.search': {
    method: 'GET',
    path: (req) => {
      const qs = new URLSearchParams({ q: req.query });
      if (req.systems?.length) qs.set('systems', req.systems.join(','));
      return `api/modules/knowledge/search?${qs.toString()}`;
    },
    hasBody: false,
  },
  'knowledge.freshness': { method: 'POST', path: () => 'api/modules/knowledge/freshness', hasBody: true },
  'knowledge.draft': { method: 'POST', path: () => 'api/modules/knowledge/drafts', hasBody: true },
  'knowledge.registerSource': { method: 'POST', path: () => 'api/modules/knowledge/sources', hasBody: true },
  'knowledge.updateDistribution': {
    method: 'PUT',
    path: (req) => `api/modules/knowledge/systems/${encodeURIComponent(req.systemId)}/distribution`,
    hasBody: true,
  },
  'knowledge.checkUpstream': {
    method: 'POST',
    path: (req) =>
      req.systemId
        ? `api/modules/knowledge/check-upstream?systemId=${encodeURIComponent(req.systemId)}`
        : 'api/modules/knowledge/check-upstream',
    hasBody: false,
  },
  'knowledge.pullUpstream': {
    method: 'POST',
    path: (req) => `api/modules/knowledge/systems/${encodeURIComponent(req.systemId)}/pull-upstream`,
    hasBody: false,
  },
  'agentRuns.list': { method: 'GET', path: () => 'api/modules/agent-runs/runs', hasBody: false },
  'agentRuns.catalog': {
    method: 'GET',
    path: (req) => `api/modules/agent-runs/catalog?workdir=${encodeURIComponent(req.workdir)}`,
    hasBody: false,
  },
  'agentRuns.validate': { method: 'POST', path: () => 'api/modules/agent-runs/validate', hasBody: true },
  'agentRuns.preview': { method: 'POST', path: () => 'api/modules/agent-runs/preview', hasBody: true },
  'agentRuns.start': { method: 'POST', path: () => 'api/modules/agent-runs/runs', hasBody: true },
  'agentRuns.answer': { method: 'POST', path: (req) => `api/modules/agent-runs/runs/${encodeURIComponent(req.runId)}/answer`, hasBody: true },
  'agentRuns.decide': { method: 'POST', path: (req) => `api/modules/agent-runs/runs/${encodeURIComponent(req.runId)}/decide`, hasBody: true },
  'agentRuns.say': { method: 'POST', path: (req) => `api/modules/agent-runs/runs/${encodeURIComponent(req.runId)}/say`, hasBody: true },
  'agentRuns.cancel': { method: 'POST', path: (req) => `api/modules/agent-runs/runs/${encodeURIComponent(req.runId)}/cancel`, hasBody: true },
  'repoChanges.listRepos': { method: 'GET', path: () => 'api/modules/changes/repos', hasBody: false },
  'repoChanges.cloneRepo': { method: 'POST', path: () => 'api/modules/changes/repos/clone', hasBody: true },
  'repoChanges.ready': { method: 'GET', path: (req) => `${repoChanges(req.repoId)}/ready`, hasBody: false },
  'repoChanges.repo': { method: 'GET', path: (req) => `${repoChanges(req.repoId)}/repo`, hasBody: false },
  'repoChanges.show': {
    method: 'GET',
    path: (req) => `${repoChanges(req.repoId)}/${encodeURIComponent(req.system)}/${encodeURIComponent(req.change)}`,
    hasBody: false,
  },
  'repoChanges.context': { method: 'GET', path: (req) => `${repoChanges(req.repoId)}/context`, hasBody: false },
  'repoChanges.diff': {
    method: 'GET',
    path: (req) => `${repoChanges(req.repoId)}/${encodeURIComponent(req.system)}/${encodeURIComponent(req.change)}/diff`,
    hasBody: false,
  },
  'repoChanges.set': {
    method: 'POST',
    path: (req) => `${repoChanges(req.repoId)}/${encodeURIComponent(req.system)}/${encodeURIComponent(req.change)}/set`,
    hasBody: true,
  },
  'repoChanges.delete': {
    method: 'DELETE',
    path: (req) => `${repoChanges(req.repoId)}/${encodeURIComponent(req.system)}/${encodeURIComponent(req.change)}`,
    hasBody: false,
  },
  'repoChanges.check': {
    method: 'POST',
    path: (req) => `${repoChanges(req.repoId)}/${encodeURIComponent(req.system)}/${encodeURIComponent(req.change)}/check`,
    hasBody: false,
  },
  'repoChanges.runSpec': { method: 'POST', path: (req) => `${repoChanges(req.repoId)}/runspec`, hasBody: true },
  'repoChanges.jiraSettings': { method: 'GET', path: () => 'api/modules/changes/jira/settings', hasBody: false },
  'repoChanges.jiraSaveSettings': { method: 'PUT', path: () => 'api/modules/changes/jira/settings', hasBody: true },
  'repoChanges.jiraSaveToken': { method: 'POST', path: () => 'api/modules/changes/jira/token', hasBody: true },
  'repoChanges.jiraStatus': { method: 'GET', path: (req) => `${repoChanges(req.repoId)}/jira/status`, hasBody: false },
  'repoChanges.jiraTicket': {
    method: 'GET',
    path: (req) =>
      `${repoChanges(req.repoId)}/jira/${encodeURIComponent(req.system)}/tickets/${encodeURIComponent(req.key)}`,
    hasBody: false,
  },
  'repoChanges.jiraTransitions': {
    method: 'GET',
    path: (req) =>
      `${repoChanges(req.repoId)}/jira/${encodeURIComponent(req.system)}/tickets/${encodeURIComponent(req.key)}/transitions`,
    hasBody: false,
  },
  'repoChanges.jiraMove': {
    method: 'POST',
    path: (req) =>
      `${repoChanges(req.repoId)}/jira/${encodeURIComponent(req.system)}/tickets/${encodeURIComponent(req.key)}/move`,
    hasBody: true,
  },
  'repoChanges.jiraSaveSite': {
    method: 'PUT',
    path: (req) => `${repoChanges(req.repoId)}/jira/${encodeURIComponent(req.system)}/site`,
    hasBody: true,
  },
  'repoChanges.jiraWhoami': {
    method: 'GET',
    path: (req) => `${repoChanges(req.repoId)}/jira/${encodeURIComponent(req.system)}/whoami`,
    hasBody: false,
  },
};

/** The Tauri command name each operation invokes on the IPC wire. */
export const COMMANDS: { [K in OperationName]: string } = {
  'deployment.brand': 'deployment_brand',
  'deployment.modules': 'deployment_modules',
  'auth.me': 'auth_me',
  'gate.submit': 'gate_submit',
  'gate.list': 'gate_list',
  'gate.get': 'gate_get',
  'gate.decide': 'gate_decide',
  'gate.retryEffect': 'gate_retry_effect',
  'catalog.list': 'catalog_list',
  'catalog.get': 'catalog_get',
  'catalog.history': 'catalog_history',
  'catalog.propose': 'catalog_propose',
  'catalog.upstream': 'catalog_upstream',
  'catalog.saveUpstream': 'catalog_save_upstream',
  'catalog.checkUpstream': 'catalog_check_upstream',
  'catalog.pullUpstream': 'catalog_pull_upstream',
  'knowledge.overview': 'knowledge_overview',
  'knowledge.system': 'knowledge_system',
  'knowledge.diff': 'knowledge_diff',
  'knowledge.search': 'knowledge_search',
  'knowledge.freshness': 'knowledge_freshness',
  'knowledge.draft': 'knowledge_draft',
  'knowledge.registerSource': 'knowledge_register_source',
  'knowledge.updateDistribution': 'knowledge_update_distribution',
  'knowledge.checkUpstream': 'knowledge_check_upstream',
  'knowledge.pullUpstream': 'knowledge_pull_upstream',
  'agentRuns.list': 'agent_runs_list',
  'agentRuns.catalog': 'agent_runs_catalog',
  'agentRuns.validate': 'agent_runs_validate',
  'agentRuns.preview': 'agent_runs_preview',
  'agentRuns.start': 'agent_runs_start',
  'agentRuns.answer': 'agent_runs_answer',
  'agentRuns.decide': 'agent_runs_decide',
  'agentRuns.say': 'agent_runs_say',
  'agentRuns.cancel': 'agent_runs_cancel',
  'repoChanges.listRepos': 'repo_changes_list_repos',
  'repoChanges.cloneRepo': 'repo_changes_clone_repo',
  'repoChanges.ready': 'repo_changes_ready',
  'repoChanges.repo': 'repo_changes_repo',
  'repoChanges.show': 'repo_changes_show',
  'repoChanges.context': 'repo_changes_context',
  'repoChanges.diff': 'repo_changes_diff',
  'repoChanges.set': 'repo_changes_set',
  'repoChanges.delete': 'repo_changes_delete',
  'repoChanges.check': 'repo_changes_check',
  'repoChanges.runSpec': 'repo_changes_run_spec',
  'repoChanges.jiraSettings': 'repo_changes_jira_settings',
  'repoChanges.jiraSaveSettings': 'repo_changes_jira_save_settings',
  'repoChanges.jiraSaveToken': 'repo_changes_jira_save_token',
  'repoChanges.jiraStatus': 'repo_changes_jira_status',
  'repoChanges.jiraTicket': 'repo_changes_jira_ticket',
  'repoChanges.jiraTransitions': 'repo_changes_jira_transitions',
  'repoChanges.jiraMove': 'repo_changes_jira_move',
  'repoChanges.jiraSaveSite': 'repo_changes_jira_save_site',
  'repoChanges.jiraWhoami': 'repo_changes_jira_whoami',
};
