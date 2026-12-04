import { DestroyRef, Injectable, inject } from '@angular/core';
import { SeverityNumber, logs, type Attributes } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { LoggerProvider, SimpleLogRecordProcessor } from '@opentelemetry/sdk-logs';
import {
  DOJO_EVENT_TOPICS,
  createDojoLogger,
  type DojoBusEvent,
  type DojoLogRecord,
  type DojoLogSeverity,
  type DojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import { ShellAuthService, ShellBrandService, ShellEventBusService } from '../shell-contract';
import { ACTIVITY_LOG_STORE } from './activity-log.store';
import { ActivityLogExporter, DOJO_OTEL_LOG_PROCESSORS } from './otel-activity-log.exporter';

const SEVERITY_MAP: Record<DojoLogSeverity, { readonly number: SeverityNumber; readonly text: string }> = {
  debug: { number: SeverityNumber.DEBUG, text: 'DEBUG' },
  info: { number: SeverityNumber.INFO, text: 'INFO' },
  warn: { number: SeverityNumber.WARN, text: 'WARN' },
  error: { number: SeverityNumber.ERROR, text: 'ERROR' },
};

/**
 * In-process OpenTelemetry logger bridge for the console shell.
 *
 * Subscribes to `DOJO_EVENT_TOPICS.logRecord` on `DOJO_EVENT_BUS` so every federated module (and shell service) logs
 * user actions, results, and failures into one shared OTel `LoggerProvider` pipeline backed by `ACTIVITY_LOG_STORE`
 * and any additional `DOJO_OTEL_LOG_PROCESSORS` (such as a future OTLP sink).
 */
@Injectable({ providedIn: 'root' })
export class OtelActivityLoggerService {
  private readonly bus = inject(ShellEventBusService);
  private readonly store = inject(ACTIVITY_LOG_STORE);
  private readonly auth = inject(ShellAuthService);
  private readonly brand = inject(ShellBrandService);
  private readonly extraProcessors = inject(DOJO_OTEL_LOG_PROCESSORS, { optional: true }) ?? [];
  private readonly destroyRef = inject(DestroyRef);

  private provider: LoggerProvider | null = null;
  private started = false;

  /** Subscribes to `log.record` events on the shared event bus immediately. */
  start(): void {
    if (this.started) return;
    this.started = true;

    this.bus.on<DojoLogRecord>(
      DOJO_EVENT_TOPICS.logRecord,
      (event: DojoBusEvent<DojoLogRecord>) => {
        if (!isValidLogRecord(event.payload)) return;
        this.emit(event.sourceModule, event.payload, event.correlationId);
      },
      this.destroyRef,
    );

    this.destroyRef.onDestroy(() => {
      void this.provider?.shutdown();
      this.provider = null;
      this.started = false;
    });
  }

  /** Emits an OpenTelemetry `LogRecord` directly through the shell's `LoggerProvider`. */
  emit(sourceModule: string, record: DojoLogRecord, correlationId?: string): void {
    if (!this.started) this.start();
    const provider = this.ensureProvider();

    const severity = SEVERITY_MAP[record.severity] ?? SEVERITY_MAP.info;
    const attributes: Attributes = {
      'dojo.module': sourceModule,
      'dojo.category': record.category,
      ...(correlationId ? { 'dojo.correlation_id': correlationId } : {}),
    };

    const subject = this.auth.user()?.subject;
    if (subject) {
      attributes['enduser.id'] = subject;
    }

    if (record.attributes) {
      for (const [key, value] of Object.entries(record.attributes)) {
        attributes[key] = Array.isArray(value) ? [...value] : value;
      }
    }

    provider.getLogger(sourceModule).emit({
      severityNumber: severity.number,
      severityText: severity.text,
      body: record.body,
      ...(record.eventName ? { eventName: record.eventName } : {}),
      attributes,
    });
  }

  /** Convenience factory for shell services logging via the shared `DOJO_EVENT_BUS` topic. */
  createLogger(sourceModule: string): DojoLogger {
    return createDojoLogger(this.bus, sourceModule);
  }

  private ensureProvider(): LoggerProvider {
    if (this.provider) return this.provider;

    const serviceName = this.brand.product().shortName.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'console';
    const exporter = new ActivityLogExporter(this.store);
    const processor = new SimpleLogRecordProcessor({ exporter });

    this.provider = new LoggerProvider({
      resource: resourceFromAttributes({
        'service.name': serviceName,
      }),
      processors: [processor, ...this.extraProcessors],
    });

    logs.setGlobalLoggerProvider(this.provider);
    return this.provider;
  }
}

function isValidLogRecord(value: unknown): value is DojoLogRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<DojoLogRecord>;
  return typeof candidate.body === 'string' && typeof candidate.severity === 'string' && typeof candidate.category === 'string';
}
