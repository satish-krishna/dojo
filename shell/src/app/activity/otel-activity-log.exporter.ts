import { SeverityNumber } from '@opentelemetry/api';
import { ExportResultCode, hrTimeToMilliseconds, type ExportResult } from '@opentelemetry/core';
import type { LogRecordExporter, ReadableLogRecord } from '@opentelemetry/sdk-logs';
import type { DojoLogCategory, DojoLogSeverity } from '@satish-krishna/dojo-shell-contract';
import type { ActivityLogStore, DojoActivityLogEntry } from './activity-log.store';

export { DOJO_OTEL_LOG_PROCESSORS } from './otel-activity-log.tokens';

/**
 * OpenTelemetry `LogRecordExporter` that adapts `ReadableLogRecord`s into the abstracted `ActivityLogStore`.
 */
export class ActivityLogExporter implements LogRecordExporter {
  private sequence = 0;

  constructor(private readonly store: ActivityLogStore) {}

  export(logs: ReadableLogRecord[], resultCallback: (result: ExportResult) => void): void {
    try {
      for (const record of logs) {
        this.store.append(this.toEntry(record));
      }
      resultCallback({ code: ExportResultCode.SUCCESS });
    } catch (error) {
      resultCallback({
        code: ExportResultCode.FAILED,
        error: error instanceof Error ? error : new Error(String(error)),
      });
    }
  }

  forceFlush(): Promise<void> {
    return Promise.resolve();
  }

  shutdown(): Promise<void> {
    return Promise.resolve();
  }

  private toEntry(record: ReadableLogRecord): DojoActivityLogEntry {
    const rawAttributes = record.attributes ?? {};
    const attributes: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawAttributes)) {
      if (value === undefined || value === null) continue;
      if (key === 'dojo.module' || key === 'dojo.category' || key === 'dojo.correlation_id') continue;
      attributes[key] = Array.isArray(value) ? value.join(', ') : String(value);
    }

    const severityNumber = record.severityNumber ?? SeverityNumber.INFO;
    const severity = mapSeverityNumber(severityNumber);
    const category = parseCategory(rawAttributes['dojo.category']);
    const sourceModule =
      typeof rawAttributes['dojo.module'] === 'string' && rawAttributes['dojo.module']
        ? rawAttributes['dojo.module']
        : record.instrumentationScope.name || 'shell';
    const correlationId =
      typeof rawAttributes['dojo.correlation_id'] === 'string' ? rawAttributes['dojo.correlation_id'] : undefined;

    return {
      id: `log-${++this.sequence}`,
      timestamp: new Date(hrTimeToMilliseconds(record.hrTime)).toISOString(),
      observedTimestamp: new Date(hrTimeToMilliseconds(record.hrTimeObserved)).toISOString(),
      severityNumber,
      severityText: record.severityText ?? severity.toUpperCase(),
      severity,
      category,
      sourceModule,
      body: typeof record.body === 'string' ? record.body : JSON.stringify(record.body ?? ''),
      ...(record.eventName ? { eventName: record.eventName } : {}),
      ...(correlationId ? { correlationId } : {}),
      attributes,
    };
  }
}

function mapSeverityNumber(severityNumber: number): DojoLogSeverity {
  if (severityNumber >= SeverityNumber.ERROR) return 'error';
  if (severityNumber >= SeverityNumber.WARN) return 'warn';
  if (severityNumber >= SeverityNumber.INFO) return 'info';
  return 'debug';
}

function parseCategory(value: unknown): DojoLogCategory {
  if (value === 'action' || value === 'result' || value === 'failure' || value === 'system') {
    return value;
  }
  return 'system';
}
