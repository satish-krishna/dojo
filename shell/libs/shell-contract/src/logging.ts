import { DOJO_EVENT_TOPICS, type DojoEventBusPort } from './ports.js';

export type DojoLogSeverity = 'debug' | 'info' | 'warn' | 'error';

export type DojoLogCategory = 'action' | 'result' | 'failure' | 'system';

export type DojoLogAttributeValue =
  | string
  | number
  | boolean
  | readonly string[]
  | readonly number[]
  | readonly boolean[];

export type DojoLogAttributes = Readonly<Record<string, DojoLogAttributeValue>>;

/**
 * OpenTelemetry-aligned log record payload published onto `DOJO_EVENT_BUS` under `DOJO_EVENT_TOPICS.logRecord`.
 * Modules stay lightweight and decoupled from the shell's OpenTelemetry SDK and sink implementation.
 */
export interface DojoLogRecord {
  readonly severity: DojoLogSeverity;
  readonly category: DojoLogCategory;
  readonly body: string;
  readonly attributes?: DojoLogAttributes;
  readonly eventName?: string;
}

/** Ergonomic module-scoped logger backed by `DOJO_EVENT_BUS` (`log.record`). */
export interface DojoLogger {
  log(record: DojoLogRecord, correlationId?: string): void;
  debug(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory, correlationId?: string): void;
  info(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory, correlationId?: string): void;
  warn(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory, correlationId?: string): void;
  error(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory, correlationId?: string): void;
  action(body: string, attributes?: DojoLogAttributes, correlationId?: string): void;
  result(body: string, attributes?: DojoLogAttributes, correlationId?: string): void;
  failure(body: string, error?: unknown, attributes?: DojoLogAttributes, correlationId?: string): void;
  /**
   * Executes a sync or async unit of work with a shared correlation ID, automatically logging
   * `action` before execution and `result` or `failure` with `duration_ms` upon completion.
   */
  track<T>(label: string, work: () => Promise<T>, attributes?: DojoLogAttributes): Promise<T>;
  track<T>(label: string, work: () => T, attributes?: DojoLogAttributes): T;
}

let correlationSequence = 0;

/** Generates a URL- and header-safe correlation ID for linking frontend activity logs with backend requests. */
export function createCorrelationId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  if (uuid) return uuid;
  return `corr-${Date.now().toString(36)}-${(++correlationSequence).toString(36)}`;
}

function nowMs(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return (
    value !== null &&
    (typeof value === 'object' || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * The text of a failure for `exception.message`. An `Error`, or any object carrying a string `message`
 * (such as the shell's normalized AppError), gives its message; a string is kept as is; any other object
 * is written as JSON, so the activity log never shows `[object Object]`.
 */
export function describeErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.length > 0) return message;
    try {
      const json = JSON.stringify(error);
      if (json !== undefined) return json;
    } catch {
      // A circular object falls through to String().
    }
  }
  return String(error);
}

/** The kind of a failure for `exception.type`: an `Error`'s name, or an object's string `name` or `kind`. */
export function describeErrorType(error: unknown): string | undefined {
  if (error instanceof Error) return error.name || undefined;
  if (typeof error === 'object' && error !== null) {
    const { name, kind } = error as { name?: unknown; kind?: unknown };
    if (typeof name === 'string' && name.length > 0) return name;
    if (typeof kind === 'string' && kind.length > 0) return kind;
  }
  return undefined;
}

/**
 * Creates a module-scoped logger that publishes OpenTelemetry-aligned `DojoLogRecord` entries onto the shared
 * `DOJO_EVENT_BUS` (`DOJO_EVENT_TOPICS.logRecord`), keeping the shell contract at five `InjectionToken`s.
 */
export function createDojoLogger(bus: DojoEventBusPort, sourceModule: string): DojoLogger {
  const log = (record: DojoLogRecord, correlationId?: string): void => {
    bus.publish<DojoLogRecord>({
      type: DOJO_EVENT_TOPICS.logRecord,
      sourceModule,
      ...(correlationId ? { correlationId } : {}),
      payload: record,
    });
  };

  const action = (body: string, attributes?: DojoLogAttributes, correlationId?: string): void =>
    log({ severity: 'info', category: 'action', body, attributes }, correlationId);

  const result = (body: string, attributes?: DojoLogAttributes, correlationId?: string): void =>
    log({ severity: 'info', category: 'result', body, attributes }, correlationId);

  const failure = (
    body: string,
    error?: unknown,
    attributes?: DojoLogAttributes,
    correlationId?: string,
  ): void => {
    const errorAttributes: Record<string, DojoLogAttributeValue> = { ...(attributes ?? {}) };
    if (error !== undefined) {
      errorAttributes['exception.message'] = describeErrorMessage(error);
      const type = describeErrorType(error);
      if (type) {
        errorAttributes['exception.type'] = type;
      }
    }
    log(
      {
        severity: 'error',
        category: 'failure',
        body,
        attributes: Object.keys(errorAttributes).length > 0 ? errorAttributes : undefined,
      },
      correlationId,
    );
  };

  function track<T>(label: string, work: () => Promise<T>, attributes?: DojoLogAttributes): Promise<T>;
  function track<T>(label: string, work: () => T, attributes?: DojoLogAttributes): T;
  function track<T>(label: string, work: () => T | Promise<T>, attributes?: DojoLogAttributes): T | Promise<T> {
    const correlationId = createCorrelationId();
    const startedAt = nowMs();
    action(label, attributes, correlationId);

    const recordSuccess = (): void => {
      const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
      result(`${label} completed`, { ...(attributes ?? {}), duration_ms: durationMs }, correlationId);
    };

    const recordFailure = (error: unknown): void => {
      const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
      failure(`${label} failed`, error, { ...(attributes ?? {}), duration_ms: durationMs }, correlationId);
    };

    try {
      const outcome = work();
      if (isPromiseLike<T>(outcome)) {
        return Promise.resolve(outcome).then(
          (resolved) => {
            recordSuccess();
            return resolved;
          },
          (error: unknown) => {
            recordFailure(error);
            throw error;
          },
        );
      }
      recordSuccess();
      return outcome;
    } catch (error) {
      recordFailure(error);
      throw error;
    }
  }

  return {
    log,
    debug: (body, attributes, category = 'system', correlationId) =>
      log({ severity: 'debug', category, body, attributes }, correlationId),
    info: (body, attributes, category = 'system', correlationId) =>
      log({ severity: 'info', category, body, attributes }, correlationId),
    warn: (body, attributes, category = 'system', correlationId) =>
      log({ severity: 'warn', category, body, attributes }, correlationId),
    error: (body, attributes, category = 'failure', correlationId) =>
      log({ severity: 'error', category, body, attributes }, correlationId),
    action,
    result,
    failure,
    track,
  };
}
