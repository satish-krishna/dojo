import { SeverityNumber, logs, type Attributes } from '@opentelemetry/api';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { LoggerProvider, SimpleLogRecordProcessor, type LogRecordProcessor } from '@opentelemetry/sdk-logs';
import type { DojoLogRecord, DojoLogSeverity } from '@satish-krishna/dojo-shell-contract';
import type { ActivityLogStore } from './activity-log.store';
import { ActivityLogExporter } from './otel-activity-log.exporter';

const SEVERITY_MAP: Record<DojoLogSeverity, { readonly number: SeverityNumber; readonly text: string }> = {
  debug: { number: SeverityNumber.DEBUG, text: 'DEBUG' },
  info: { number: SeverityNumber.INFO, text: 'INFO' },
  warn: { number: SeverityNumber.WARN, text: 'WARN' },
  error: { number: SeverityNumber.ERROR, text: 'ERROR' },
};

export interface OtelEmitPayload {
  readonly sourceModule: string;
  readonly record: DojoLogRecord;
  readonly correlationId?: string;
  readonly subject?: string;
}

export interface OtelRuntime {
  emit(payload: OtelEmitPayload): void;
  shutdown(): Promise<void>;
}

/**
 * Lazy-loaded OpenTelemetry Logs SDK runtime. Kept in its own dynamic chunk so `@opentelemetry/*` is only fetched
 * when the first log record is emitted, keeping the initial shell bundle lean.
 */
export function createOtelRuntime(
  serviceName: string,
  store: ActivityLogStore,
  extraProcessors: readonly LogRecordProcessor[],
): OtelRuntime {
  const exporter = new ActivityLogExporter(store);
  const processor = new SimpleLogRecordProcessor({ exporter });

  const provider = new LoggerProvider({
    resource: resourceFromAttributes({
      'service.name': serviceName,
    }),
    processors: [processor, ...extraProcessors],
  });

  logs.setGlobalLoggerProvider(provider);

  return {
    emit({ sourceModule, record, correlationId, subject }: OtelEmitPayload): void {
      const severity = SEVERITY_MAP[record.severity] ?? SEVERITY_MAP.info;
      const attributes: Attributes = {
        'dojo.module': sourceModule,
        'dojo.category': record.category,
        ...(correlationId ? { 'dojo.correlation_id': correlationId } : {}),
        ...(subject ? { 'enduser.id': subject } : {}),
      };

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
    },
    shutdown: () => provider.shutdown(),
  };
}
