import { InjectionToken } from '@angular/core';
import type { LogRecordProcessor } from '@opentelemetry/sdk-logs';

/**
 * Optional additional OpenTelemetry `LogRecordProcessor`s (for example `BatchLogRecordProcessor` with an
 * `OTLPLogExporter`) composed onto the shell's `LoggerProvider` alongside the in-session activity store.
 *
 * Kept in a type-only token module so `@opentelemetry/sdk-logs` is never pulled into the initial shell bundle.
 */
export const DOJO_OTEL_LOG_PROCESSORS = new InjectionToken<readonly LogRecordProcessor[]>('DOJO_OTEL_LOG_PROCESSORS');
