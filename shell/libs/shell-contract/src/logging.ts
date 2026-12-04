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
  debug(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory): void;
  info(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory): void;
  warn(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory): void;
  error(body: string, attributes?: DojoLogAttributes, category?: DojoLogCategory): void;
  action(body: string, attributes?: DojoLogAttributes): void;
  result(body: string, attributes?: DojoLogAttributes): void;
  failure(body: string, error?: unknown, attributes?: DojoLogAttributes): void;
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

  return {
    log,
    debug: (body, attributes, category = 'system') => log({ severity: 'debug', category, body, attributes }),
    info: (body, attributes, category = 'system') => log({ severity: 'info', category, body, attributes }),
    warn: (body, attributes, category = 'system') => log({ severity: 'warn', category, body, attributes }),
    error: (body, attributes, category = 'failure') => log({ severity: 'error', category, body, attributes }),
    action: (body, attributes) => log({ severity: 'info', category: 'action', body, attributes }),
    result: (body, attributes) => log({ severity: 'info', category: 'result', body, attributes }),
    failure: (body, error, attributes) => {
      const errorAttributes: Record<string, DojoLogAttributeValue> = { ...(attributes ?? {}) };
      if (error !== undefined) {
        errorAttributes['exception.message'] = error instanceof Error ? error.message : String(error);
        if (error instanceof Error && error.name) {
          errorAttributes['exception.type'] = error.name;
        }
      }
      log({
        severity: 'error',
        category: 'failure',
        body,
        attributes: Object.keys(errorAttributes).length > 0 ? errorAttributes : undefined,
      });
    },
  };
}
