import type {
  HoshinAction,
  HoshinChangeView,
  HoshinCheck,
  HoshinDiff,
  HoshinKnowledge,
  HoshinReadiness,
  HoshinRepoView,
  HoshinRunRequest,
  KataChangesBackend,
  RunSpec,
} from '@satish-krishna/kata-runner';
import type { JiraSettings, KataJiraBackendPort } from '../../contracts';
import type { RepoChangesOperations } from './repo-changes.operations';

/** What the change screens show when no cloned repository is open. */
export const NO_SOURCE_MESSAGE = 'Clone or open a repository to work its changes.';

/** The screens show a failure's `Error.message`; the transport rejects with a plain `AppError` object. */
function asError(cause: unknown): Error {
  if (cause instanceof Error) return cause;
  const message = (cause as { message?: unknown } | null)?.message;
  return new Error(typeof message === 'string' && message.length > 0 ? message : String(cause));
}

async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw asError(cause);
  }
}

/**
 * `@satish-krishna/kata-runner`'s `KataChangesBackend` over the host's cloned repository API. The screens' "folder" is
 * the cloned repository's slug id under `<dataDir>/repos/<repoId>/`, so the browser never names an arbitrary path on
 * the host, and the `root` the screens pass back is ignored for the same reason.
 */
export class DojoKataChangesBackend implements KataChangesBackend {
  /** The cloned repository the screens have open, from their last `repo` call. */
  private repoId: string | null = null;
  readonly jira: KataJiraBackendPort;

  constructor(private readonly operations: RepoChangesOperations) {
    this.jira = {
      status: (_root: string) => call(() => this.operations.jiraStatus(this.source())),
      ticket: (_root: string, system: string, key: string) =>
        call(() => this.operations.jiraTicket(this.source(), system, key)),
      transitions: (_root: string, system: string, key: string) =>
        call(() => this.operations.jiraTransitions(this.source(), system, key)),
      move: (_root: string, system: string, key: string, transition: string) =>
        call(() => this.operations.jiraMove(this.source(), system, key, transition)),
      settings: () => call(() => this.operations.jiraSettings()),
      saveSettings: (settings: JiraSettings) => call(() => this.operations.jiraSaveSettings(settings)),
      saveToken: (host: string, token: string) =>
        call(async () => {
          await this.operations.jiraSaveToken(host, token);
        }),
      saveSite: (_root: string, system: string, host: string, project: string | null) =>
        call(() => this.operations.jiraSaveSite(this.source(), system, host, project)),
      whoami: (_root: string, system: string) => call(() => this.operations.jiraWhoami(this.source(), system)),
    };
  }

  ready(workdir: string | null): Promise<HoshinReadiness> {
    if (workdir === null) return Promise.reject(new Error(NO_SOURCE_MESSAGE));
    return call(() => this.operations.ready(workdir));
  }

  repo(folder: string): Promise<HoshinRepoView> {
    this.repoId = folder;
    return call(() => this.operations.repo(folder));
  }

  show(_root: string, system: string, change: string): Promise<HoshinChangeView> {
    return call(() => this.operations.show(this.source(), system, change));
  }

  context(_root: string): Promise<readonly HoshinKnowledge[]> {
    return call(() => this.operations.context(this.source()));
  }

  diff(_root: string, system: string, change: string): Promise<HoshinDiff> {
    return call(() => this.operations.diff(this.source(), system, change));
  }

  set(_root: string, system: string, change: string, action: HoshinAction): Promise<HoshinChangeView> {
    return call(() => this.operations.set(this.source(), system, change, action));
  }

  delete(_root: string, system: string, change: string): Promise<HoshinRepoView> {
    return call(() => this.operations.delete(this.source(), system, change));
  }

  check(_root: string, system: string, change: string): Promise<readonly HoshinCheck[]> {
    return call(() => this.operations.check(this.source(), system, change));
  }

  runSpec(_root: string, request: HoshinRunRequest): Promise<RunSpec> {
    return call(() => this.operations.runSpec(this.source(), request));
  }

  private source(): string {
    if (this.repoId === null) throw new Error(NO_SOURCE_MESSAGE);
    return this.repoId;
  }
}
