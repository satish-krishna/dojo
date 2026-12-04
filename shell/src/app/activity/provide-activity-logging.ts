import { type EnvironmentProviders, inject, makeEnvironmentProviders, provideAppInitializer } from '@angular/core';
import { ACTIVITY_LOG_STORE, InMemoryActivityLogStore } from './activity-log.store';
import { OtelActivityLoggerService } from './otel-activity-logger.service';

/**
 * Registers the abstracted in-session `ACTIVITY_LOG_STORE` and boots `OtelActivityLoggerService` at application start
 * so every `log.record` event published on `DOJO_EVENT_BUS` flows through OpenTelemetry from the start of the session.
 */
export function provideActivityLogging(): EnvironmentProviders {
  return makeEnvironmentProviders([
    { provide: ACTIVITY_LOG_STORE, useExisting: InMemoryActivityLogStore },
    provideAppInitializer(() => {
      inject(OtelActivityLoggerService).start();
    }),
  ]);
}
