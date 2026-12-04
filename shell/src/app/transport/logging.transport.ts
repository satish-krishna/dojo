import { Injectable } from '@angular/core';
import {
  createCorrelationId,
  createDojoLogger,
  type DojoEventBusPort,
  type DojoLogAttributes,
  type DojoLogAttributeValue,
} from '@satish-krishna/dojo-shell-contract';
import { type InvokeArgs } from '@tauri-apps/api/core';
import { defer, type Observable, tap } from 'rxjs';
import { COMMANDS, ROUTES, type OperationName, type Req, type Res } from '../contracts';
import type { InvokeFn } from './ipc.transport';
import { Transport } from './transport.port';

/**
 * Synchronous hand-off for the active `LoggingTransport` correlation ID into `HttpTransport`'s `HttpContext`
 * without changing the `Transport.request(op, payload)` contract.
 */
@Injectable({ providedIn: 'root' })
export class TransportCorrelationContext {
  currentId: string | null = null;
}

const TRANSPORT_COMMAND_NAMES = new Set<string>(Object.values(COMMANDS));
const SILENT_IPC_COMMANDS = new Set<string>(['knowledge_sidecar_url']);
const SAFE_PAYLOAD_KEYS = [
  'systemId',
  'version',
  'from',
  'to',
  'kind',
  'action',
  'resourceType',
  'resourceId',
  'workspaceName',
  'deployment',
] as const;

/** Maps a typed transport operation name (for example `knowledge.overview`) to its owning Dojo module ID. */
export function inferModuleFromOperation(op: OperationName): string {
  const prefix = op.split('.')[0]?.toLowerCase() ?? 'shell';
  if (prefix === 'auth' || prefix === 'deployment') return 'shell';
  return prefix;
}

/** Maps a direct Tauri IPC command name (for example `knowledge_sync_workspace`) to its owning module ID. */
export function inferModuleFromIpcCommand(cmd: string): string {
  const prefix = cmd.split('_')[0]?.toLowerCase() ?? 'desktop';
  if (prefix === 'desktop') return 'settings';
  if (prefix === 'auth' || prefix === 'deployment') return 'shell';
  return prefix;
}

function nowMs(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

function safePayloadAttributes(payload: unknown): Record<string, DojoLogAttributeValue> {
  if (!payload || typeof payload !== 'object') return {};
  const record = payload as Record<string, unknown>;
  const attrs: Record<string, DojoLogAttributeValue> = {};

  for (const key of SAFE_PAYLOAD_KEYS) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      attrs[`dojo.param.${key}`] = value.trim().slice(0, 120);
    }
  }

  if (typeof record['query'] === 'string' && record['query'].trim()) {
    attrs['dojo.param.query'] = record['query'].trim().slice(0, 80);
  }
  if (Array.isArray(record['systems'])) {
    attrs['dojo.param.systems_count'] = record['systems'].length;
  }

  return attrs;
}

/**
 * Decorator around `NormalizingTransport` that automatically records every typed service call (`knowledge.*`,
 * `gate.*`, `auth.*`, `deployment.*`, and future module operations) into the shell's OpenTelemetry activity log
 * across both HTTP and Tauri IPC wires.
 *
 * @capability transport.logging
 * @intent Zero-boilerplate service call logging for every module using jig's transport seam.
 * @reuse Wrap `NormalizingTransport` inside `provideTransport`.
 */
export class LoggingTransport extends Transport {
  constructor(
    private readonly inner: Transport,
    private readonly bus: DojoEventBusPort,
    private readonly wire: 'http' | 'ipc',
    private readonly correlation?: TransportCorrelationContext,
  ) {
    super();
  }

  request<K extends OperationName>(op: K, payload: Req<K>): Observable<Res<K>> {
    return defer(() => {
      const correlationId = createCorrelationId();
      const startedAt = nowMs();
      const route = ROUTES[op];
      const sourceModule = inferModuleFromOperation(op);
      const isBootstrap = op.startsWith('deployment.');
      const isMutation = route.method !== 'GET';
      const logger = createDojoLogger(this.bus, sourceModule);

      const baseAttrs: DojoLogAttributes = {
        'rpc.method': op,
        'http.method': route.method,
        'transport.wire': this.wire,
        ...safePayloadAttributes(payload),
      };

      if (isMutation) {
        logger.action(`${route.method} ${op}`, baseAttrs, correlationId);
      }

      let source$: Observable<Res<K>>;
      if (this.correlation) {
        this.correlation.currentId = correlationId;
      }
      try {
        source$ = this.inner.request(op, payload);
      } finally {
        if (this.correlation) {
          this.correlation.currentId = null;
        }
      }

      return source$.pipe(
        tap({
          next: () => {
            const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
            const attrs: DojoLogAttributes = { ...baseAttrs, duration_ms: durationMs };
            if (isBootstrap) {
              logger.info(`Loaded ${op}`, attrs, 'system', correlationId);
            } else {
              logger.result(`${route.method} ${op} succeeded`, attrs, correlationId);
            }
          },
          error: (error: unknown) => {
            const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
            logger.failure(`${route.method} ${op} failed`, error, { ...baseAttrs, duration_ms: durationMs }, correlationId);
          },
        }),
      );
    });
  }
}

/**
 * Wraps the Tauri `invoke` function so direct desktop commands outside `Transport` (such as
 * `knowledge_sync_workspace`, `knowledge_launch_assistant`, `desktop_save_settings`, etc.) are logged
 * automatically without double-logging commands already handled by `LoggingTransport`.
 */
export function createLoggingInvoke(inner: InvokeFn, bus: DojoEventBusPort): InvokeFn {
  return async <T>(cmd: string, args?: InvokeArgs): Promise<T> => {
    if (TRANSPORT_COMMAND_NAMES.has(cmd) || SILENT_IPC_COMMANDS.has(cmd)) {
      return inner<T>(cmd, args);
    }

    const correlationId = createCorrelationId();
    const startedAt = nowMs();
    const sourceModule = inferModuleFromIpcCommand(cmd);
    const logger = createDojoLogger(bus, sourceModule);
    const isRead = cmd.includes('_get_') || cmd.includes('_check_') || cmd.includes('_test_');
    const baseAttrs: DojoLogAttributes = {
      'rpc.method': cmd,
      'transport.wire': 'ipc',
    };

    if (!isRead) {
      logger.action(`IPC ${cmd}`, baseAttrs, correlationId);
    }

    try {
      const result = await inner<T>(cmd, args);
      const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
      logger.result(`IPC ${cmd} succeeded`, { ...baseAttrs, duration_ms: durationMs }, correlationId);
      return result;
    } catch (error) {
      const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
      logger.failure(`IPC ${cmd} failed`, error, { ...baseAttrs, duration_ms: durationMs }, correlationId);
      throw error;
    }
  };
}
