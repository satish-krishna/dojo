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
import type { RepoChangesOperations } from './repo-changes.operations';

/** What the change screens show when no repository source is open. */
export const NO_SOURCE_MESSAGE = 'Open a repository source from the Knowledge Base to see its changes.';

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
 * `@satish-krishna/kata-runner`'s `KataChangesBackend` over Dojo's repository changes API. The screens' "folder" is the
 * repository source's system id: the host picks the work clone from it, so the browser never names a path on the host,
 * and the `root` the screens pass back is ignored for the same reason.
 */
export class DojoKataChangesBackend implements KataChangesBackend {
  /** The source the screens have open, from their last `repo` call. */
  private systemId: string | null = null;

  constructor(private readonly operations: RepoChangesOperations) {}

  ready(workdir: string | null): Promise<HoshinReadiness> {
    if (workdir === null) return Promise.reject(new Error(NO_SOURCE_MESSAGE));
    return call(() => this.operations.ready(workdir));
  }

  repo(folder: string): Promise<HoshinRepoView> {
    this.systemId = folder;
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

  check(_root: string, system: string, change: string): Promise<readonly HoshinCheck[]> {
    return call(() => this.operations.check(this.source(), system, change));
  }

  runSpec(_root: string, request: HoshinRunRequest): Promise<RunSpec> {
    return call(() => this.operations.runSpec(this.source(), request));
  }

  private source(): string {
    if (this.systemId === null) throw new Error(NO_SOURCE_MESSAGE);
    return this.systemId;
  }
}
