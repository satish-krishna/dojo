import { HttpClient, HttpContext } from '@angular/common/http';
import { Injectable, InjectionToken, inject } from '@angular/core';
import type { Observable } from 'rxjs';
import { ROUTES, type OperationName, type Req, type Res } from '../contracts';
import { CORRELATION_ID_CONTEXT, SKIP_HTTP_ACTIVITY_LOG } from './http-logging.interceptor';
import { TransportCorrelationContext } from './logging.transport';
import { Transport } from './transport.port';

/** Base URL of the .NET API. Provided only in the web bootstrap; unused under Tauri. */
export const API_BASE_URL = new InjectionToken<string>('API_BASE_URL');

/**
 * The HTTP wire: maps each operation onto its route from the registry and calls
 * the .NET API through HttpClient. Auth belongs in an HttpInterceptor, never here.
 *
 * @capability transport.http
 * @intent The thin-client wire; route knowledge lives in the registry, not in callers.
 * @reuse Selected by provideTransport when not under Tauri. Do not call directly.
 */
@Injectable()
export class HttpTransport extends Transport {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);
  private readonly correlation = inject(TransportCorrelationContext, { optional: true });

  request<K extends OperationName>(op: K, payload: Req<K>): Observable<Res<K>> {
    const route = ROUTES[op];
    const context = new HttpContext()
      .set(SKIP_HTTP_ACTIVITY_LOG, true)
      .set(CORRELATION_ID_CONTEXT, this.correlation?.currentId ?? null);

    return this.http.request<Res<K>>(route.method, `${this.base}${route.path(payload)}`, {
      body: route.hasBody ? payload : undefined,
      context,
    });
  }
}
