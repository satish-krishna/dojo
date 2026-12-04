import { DestroyRef, Injectable, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import {
  DOJO_EVENT_TOPICS,
  createDojoLogger,
  type DojoBusEvent,
  type DojoLogRecord,
  type DojoLogger,
} from '@satish-krishna/dojo-shell-contract';
import { filter } from 'rxjs';
import { ShellAuthService, ShellBrandService, ShellEventBusService } from '../shell-contract';
import { ACTIVITY_LOG_STORE } from './activity-log.store';
import { DOJO_OTEL_LOG_PROCESSORS } from './otel-activity-log.tokens';
import type { OtelEmitPayload, OtelRuntime } from './otel-runtime';

/**
 * In-process OpenTelemetry logger bridge for the console shell.
 *
 * Subscribes to `DOJO_EVENT_TOPICS.logRecord` on `DOJO_EVENT_BUS` immediately at startup, while lazy-loading the
 * `@opentelemetry/sdk-logs` runtime chunk on the first emitted record so OpenTelemetry never inflates the initial
 * shell bundle. Records emitted while the runtime chunk is loading are queued and flushed in exact order once ready.
 */
@Injectable({ providedIn: 'root' })
export class OtelActivityLoggerService {
  private readonly bus = inject(ShellEventBusService);
  private readonly store = inject(ACTIVITY_LOG_STORE);
  private readonly auth = inject(ShellAuthService);
  private readonly brand = inject(ShellBrandService);
  private readonly router = inject(Router, { optional: true });
  private readonly extraProcessors = inject(DOJO_OTEL_LOG_PROCESSORS, { optional: true }) ?? [];
  private readonly destroyRef = inject(DestroyRef);

  private runtime: OtelRuntime | null = null;
  private runtimeLoad: Promise<OtelRuntime> | null = null;
  private readonly pending: OtelEmitPayload[] = [];
  private started = false;
  private destroyed = false;

  /** Subscribes to `log.record` events on the shared event bus and records route transitions automatically. */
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

    this.router?.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((event) => {
        this.logNavigation(event.urlAfterRedirects);
      });

    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      this.pending.length = 0;
      void this.runtime?.shutdown();
      this.runtime = null;
      this.runtimeLoad = null;
      this.started = false;
    });
  }

  private logNavigation(rawUrl: string): void {
    const path = (rawUrl.split('?')[0] ?? '/').split('#')[0] || '/';
    const segments = path.split('/').filter(Boolean);
    const first = segments[0]?.toLowerCase() ?? 'home';
    // Viewing the activity log itself should not clutter the activity log being inspected.
    if (first === 'activity') return;

    const sourceModule = first === 'home' ? 'shell' : first;
    const metaLabel = this.brand.moduleMeta(first)()?.label;
    const label = metaLabel ?? (first === 'settings' ? 'Settings' : first === 'home' ? 'Home' : first);
    this.createLogger(sourceModule).action(`Opened ${label}`, { 'ui.route': path });
  }

  /** Emits an OpenTelemetry `LogRecord` through the lazy-loaded `LoggerProvider`. */
  emit(sourceModule: string, record: DojoLogRecord, correlationId?: string): void {
    if (!this.started) this.start();
    if (this.destroyed) return;

    const payload: OtelEmitPayload = {
      sourceModule,
      record,
      correlationId,
      subject: this.auth.user()?.subject,
    };

    if (this.runtime) {
      this.runtime.emit(payload);
      return;
    }

    this.pending.push(payload);
    void this.ensureRuntime();
  }

  /** Resolves once the lazy OpenTelemetry runtime chunk has loaded and flushed any queued records. */
  async whenReady(): Promise<void> {
    if (this.runtime || !this.runtimeLoad) return;
    await this.runtimeLoad;
  }

  /** Convenience factory for shell services logging via the shared `DOJO_EVENT_BUS` topic. */
  createLogger(sourceModule: string): DojoLogger {
    return createDojoLogger(this.bus, sourceModule);
  }

  private ensureRuntime(): Promise<OtelRuntime> {
    if (this.runtime) return Promise.resolve(this.runtime);
    if (this.runtimeLoad) return this.runtimeLoad;

    this.runtimeLoad = import('./otel-runtime').then(({ createOtelRuntime }) => {
      const serviceName = this.brand.product().shortName.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'console';
      const runtime = createOtelRuntime(serviceName, this.store, this.extraProcessors);

      if (this.destroyed) {
        void runtime.shutdown();
        return runtime;
      }

      this.runtime = runtime;
      while (this.pending.length > 0) {
        const next = this.pending.shift();
        if (next) runtime.emit(next);
      }
      return runtime;
    });

    return this.runtimeLoad;
  }
}

function isValidLogRecord(value: unknown): value is DojoLogRecord {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<DojoLogRecord>;
  return typeof candidate.body === 'string' && typeof candidate.severity === 'string' && typeof candidate.category === 'string';
}
