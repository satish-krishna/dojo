import {
  HttpContextToken,
  HttpErrorResponse,
  HttpResponse,
  type HttpInterceptorFn,
} from '@angular/common/http';
import { inject } from '@angular/core';
import { createCorrelationId, createDojoLogger } from '@satish-krishna/dojo-shell-contract';
import { tap } from 'rxjs';
import { ShellEventBusService } from '../shell-contract';

/** Marks an HttpRequest that is already logged by `LoggingTransport` so the interceptor avoids duplicate entries. */
export const SKIP_HTTP_ACTIVITY_LOG = new HttpContextToken<boolean>(() => false);

/** Carries a pre-generated correlation ID from `LoggingTransport` into the outgoing `X-Correlation-Id` HTTP header. */
export const CORRELATION_ID_CONTEXT = new HttpContextToken<string | null>(() => null);

/**
 * Extracts the owning Dojo module ID from an API URL, or returns `null` for non-API/static asset requests.
 * Recognizes `/api/modules/<id>/*`, `/api/gate/*`, and other `/api/*` host endpoints.
 */
export function extractModuleFromApiPath(url: string): string | null {
  const path = sanitizeApiPath(url);
  const moduleMatch = /(?:^|\/)api\/modules\/([a-z0-9-]+)(?:\/|$)/i.exec(path);
  if (moduleMatch?.[1]) return moduleMatch[1].toLowerCase();
  if (/(?:^|\/)api\/gate(?:\/|$)/i.test(path)) return 'gate';
  if (/(?:^|\/)api(?:\/|$)/i.test(path)) return 'shell';
  return null;
}

/** Strips origin and query parameters so logged routes never expose tokens or sensitive query values. */
export function sanitizeApiPath(url: string): string {
  const withoutHash = url.split('#')[0] ?? url;
  const withoutQuery = withoutHash.split('?')[0] ?? withoutHash;
  try {
    if (/^https?:\/\//i.test(withoutQuery)) {
      return new URL(withoutQuery).pathname;
    }
  } catch {
    // Fall back to relative path string.
  }
  return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
}

function nowMs(): number {
  return typeof globalThis.performance?.now === 'function' ? globalThis.performance.now() : Date.now();
}

/**
 * Global HTTP logging and correlation interceptor for built-in and federated external modules.
 *
 * - Attaches `X-Correlation-Id` to every `/api/*` request so frontend activity logs and `.NET` host/YARP logs
 *   correlate 1:1.
 * - Automatically logs `/api/modules/<id>/*`, `/api/gate/*`, and `/api/*` calls made directly through Angular's
 *   `HttpClient` (including external Native Federation modules that do not import the shell's internal `Transport`).
 * - Skips emitting duplicate logs for requests already logged by `LoggingTransport` (`SKIP_HTTP_ACTIVITY_LOG`).
 */
export const dojoHttpLoggingInterceptor: HttpInterceptorFn = (req, next) => {
  const sourceModule = extractModuleFromApiPath(req.url);
  if (!sourceModule) {
    return next(req);
  }

  const correlationId =
    req.context.get(CORRELATION_ID_CONTEXT) ?? req.headers.get('X-Correlation-Id') ?? createCorrelationId();

  const tracedReq = req.headers.has('X-Correlation-Id')
    ? req
    : req.clone({ setHeaders: { 'X-Correlation-Id': correlationId } });

  if (req.context.get(SKIP_HTTP_ACTIVITY_LOG)) {
    return next(tracedReq);
  }

  const bus = inject(ShellEventBusService);
  const logger = createDojoLogger(bus, sourceModule);
  const method = tracedReq.method.toUpperCase();
  const route = sanitizeApiPath(tracedReq.url);
  const isMutation = method !== 'GET' && method !== 'HEAD';
  const startedAt = nowMs();

  if (isMutation) {
    logger.action(`${method} ${route}`, { 'http.method': method, 'http.route': route }, correlationId);
  }

  return next(tracedReq).pipe(
    tap({
      next: (event) => {
        if (!(event instanceof HttpResponse)) return;
        const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
        logger.result(
          `${method} ${route} (${event.status})`,
          {
            'http.method': method,
            'http.route': route,
            'http.status_code': event.status,
            duration_ms: durationMs,
          },
          correlationId,
        );
      },
      error: (error: unknown) => {
        const durationMs = Math.max(0, Math.round(nowMs() - startedAt));
        const status = error instanceof HttpErrorResponse ? error.status : undefined;
        logger.failure(
          `${method} ${route} failed`,
          error,
          {
            'http.method': method,
            'http.route': route,
            ...(status !== undefined ? { 'http.status_code': status } : {}),
            duration_ms: durationMs,
          },
          correlationId,
        );
      },
    }),
  );
};
