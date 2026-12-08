import type {
  CatalogEntry,
  KataEvent,
  KataRunInfo,
  KataRunnerBackend,
  RunSpec,
} from '@satish-krishna/kata-runner';
import { Observable, Subject, merge } from 'rxjs';
import type { KataRunPreview } from '../../contracts/operations';
import type { EventSourceFactory } from '../../shell-contract';
import type { AgentRunsOperations } from './agent-runs.operations';

const TERMINAL = new Set(['run.completed', 'run.error', 'run.cancelled']);
/** Events that change a run's row in the list (it starts or stops waiting on a person). */
const TURNING = new Set([
  'ask.requested',
  'ask.answered',
  'permission.requested',
  'permission.decided',
]);

/**
 * The run screen shows a failure's `Error.message` (the port's contract), and the transport rejects with a plain
 * `AppError` object, so a refusal such as "Sign in to start or steer a run." is turned into an `Error` here.
 */
function asError(cause: unknown): Error {
  if (cause instanceof Error) return cause;
  const message = (cause as { message?: unknown } | null)?.message;
  return new Error(typeof message === 'string' && message.length > 0 ? message : String(cause));
}

function shown<T>(call: Promise<T>): Promise<T> {
  return call.catch((cause: unknown) => {
    throw asError(cause);
  });
}

export interface DojoKataRunnerBackendOptions {
  readonly operations: AgentRunsOperations;
  /** Opens a Server-Sent Events stream (the shell's `EVENT_SOURCE_FACTORY`). */
  readonly eventSource: EventSourceFactory;
  /** The host's origin, or an empty string for the shell's own origin. */
  readonly apiOrigin: () => string;
  /** Fires on every relayed `agent-runs.*` event from the host. */
  readonly hostChanges: Observable<unknown>;
}

/**
 * Kata's run screen reaches Dojo's host through this: the request and response calls go through the transport
 * facade, and a run's events arrive over Server-Sent Events from `/api/modules/agent-runs/runs/{id}/events`, which
 * replays the run from its first event and then follows it live. The host ends the stream with an `end` event once
 * the run is over, so the browser does not reconnect and replay it again.
 */
export class DojoKataRunnerBackend implements KataRunnerBackend {
  private readonly touched = new Subject<void>();

  constructor(private readonly options: DojoKataRunnerBackendOptions) {}

  list(): Promise<readonly KataRunInfo[]> {
    return shown(this.options.operations.list());
  }

  changes(): Observable<unknown> {
    return merge(this.options.hostChanges, this.touched);
  }

  catalog(workdir: string): Promise<readonly CatalogEntry[]> {
    return shown(this.options.operations.catalog(workdir));
  }

  validate(spec: RunSpec): Promise<readonly string[]> {
    return shown(this.options.operations.validate(spec));
  }

  preview(spec: RunSpec): Promise<KataRunPreview> {
    return shown(this.options.operations.preview(spec));
  }

  start(spec: RunSpec): Promise<KataRunInfo> {
    return shown(this.options.operations.start(spec));
  }

  events(runId: string): Observable<KataEvent> {
    return new Observable<KataEvent>((subscriber) => {
      const origin = this.options.apiOrigin().replace(/\/+$/, '');
      const path = `api/modules/agent-runs/runs/${encodeURIComponent(runId)}/events`;
      const source = this.options.eventSource(origin ? `${origin}/${path}` : path);
      let done = false;
      // The browser reconnects on its own after a drop, and the host replays the run from its first event, so
      // count each connection's events and pass on only the ones not seen yet.
      let seen = 0;
      let position = 0;
      const finish = (): void => {
        if (done) return;
        done = true;
        source.close();
        this.touched.next();
        subscriber.complete();
      };
      source.onmessage = (message) => {
        let event: KataEvent;
        try {
          event = JSON.parse(message.data) as KataEvent;
        } catch {
          return;
        }
        if (typeof event?.type !== 'string') return;
        position += 1;
        if (position <= seen) return;
        seen = position;
        subscriber.next(event);
        if (TERMINAL.has(event.type)) finish();
        else if (TURNING.has(event.type)) this.touched.next();
      };
      source.onerror = () => {
        position = 0;
      };
      source.addEventListener?.('end', finish);
      return () => {
        done = true;
        source.close();
      };
    });
  }

  answer(runId: string, askId: string, answers: readonly (readonly string[])[]): Promise<void> {
    return shown(this.options.operations.answer(runId, askId, answers));
  }

  decide(
    runId: string,
    permissionId: string,
    allow: boolean,
    message: string | null,
  ): Promise<void> {
    return shown(this.options.operations.decide(runId, permissionId, allow, message));
  }

  say(runId: string, messageId: string, text: string): Promise<void> {
    return shown(this.options.operations.say(runId, messageId, text));
  }

  cancel(runId: string): Promise<void> {
    return shown(this.options.operations.cancel(runId));
  }
}
