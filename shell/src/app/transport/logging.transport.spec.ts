import { TestBed } from '@angular/core/testing';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { DOJO_EVENT_TOPICS, type DojoBusEvent, type DojoLogRecord } from '@satish-krishna/dojo-shell-contract';
import { firstValueFrom, of, throwError, type Observable } from 'rxjs';
import { vi } from 'vitest';
import type { OperationName, Req, Res } from '../contracts';
import { ShellEventBusService } from '../shell-contract';
import {
  CORRELATION_ID_CONTEXT,
  SKIP_HTTP_ACTIVITY_LOG,
  dojoHttpLoggingInterceptor,
  extractModuleFromApiPath,
  sanitizeApiPath,
} from './http-logging.interceptor';
import {
  LoggingTransport,
  TransportCorrelationContext,
  createLoggingInvoke,
  inferModuleFromIpcCommand,
  inferModuleFromOperation,
} from './logging.transport';
import { Transport } from './transport.port';

class StubTransport extends Transport {
  constructor(private readonly impl: (op: OperationName) => Observable<unknown>) {
    super();
  }

  request<K extends OperationName>(op: K, _payload: Req<K>): Observable<Res<K>> {
    return this.impl(op) as Observable<Res<K>>;
  }
}

describe('Automatic transport, IPC, and HTTP logging', () => {
  it('infers module IDs cleanly from operation names, IPC commands, and API URLs', () => {
    expect(inferModuleFromOperation('knowledge.overview')).toBe('knowledge');
    expect(inferModuleFromOperation('gate.submit')).toBe('gate');
    expect(inferModuleFromOperation('auth.me')).toBe('shell');
    expect(inferModuleFromIpcCommand('knowledge_sync_workspace')).toBe('knowledge');
    expect(inferModuleFromIpcCommand('desktop_save_settings')).toBe('settings');
    expect(extractModuleFromApiPath('/api/modules/orders/items?token=secret')).toBe('orders');
    expect(extractModuleFromApiPath('/api/gate/submissions')).toBe('gate');
    expect(extractModuleFromApiPath('deployment/brand.json')).toBeNull();
    expect(sanitizeApiPath('https://host.example/api/modules/knowledge/search?q=billing&token=abc')).toBe(
      '/api/modules/knowledge/search',
    );
  });

  it('logs GET and POST transport calls with module inference, duration, and correlationId', async () => {
    const bus = new ShellEventBusService();
    const events: DojoBusEvent<DojoLogRecord>[] = [];
    const subBus = {
      publish: <T>(evt: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>) => {
        bus.publish(evt);
        if (evt.type === DOJO_EVENT_TOPICS.logRecord) {
          events.push({
            ...(evt as Omit<DojoBusEvent<DojoLogRecord>, 'id' | 'timestamp'>),
            id: `e-${events.length + 1}`,
            timestamp: new Date().toISOString(),
          });
        }
      },
      on: bus.on.bind(bus),
    };

    const correlation = new TransportCorrelationContext();
    let seenCorrelationDuringCall: string | null = null;
    const inner = new StubTransport((op) => {
      seenCorrelationDuringCall = correlation.currentId;
      if (op === 'knowledge.pullUpstream') {
        return throwError(() => new Error('Upstream unavailable'));
      }
      return of({ ok: true });
    });

    const sut = new LoggingTransport(inner, subBus, 'http', correlation);

    // GET service call -> single info result record with safe params and duration_ms
    await firstValueFrom(sut.request('knowledge.system', { systemId: 'acme-billing', version: '2.0.0' }));
    expect(events).toHaveLength(1);
    expect(events[0].sourceModule).toBe('knowledge');
    expect(events[0].correlationId).toBeTruthy();
    expect(events[0].correlationId).toBe(seenCorrelationDuringCall);
    expect(events[0].payload).toMatchObject({
      severity: 'info',
      category: 'result',
      body: 'GET knowledge.system succeeded',
      attributes: {
        'rpc.method': 'knowledge.system',
        'http.method': 'GET',
        'transport.wire': 'http',
        'dojo.param.systemId': 'acme-billing',
        'dojo.param.version': '2.0.0',
      },
    });
    expect(typeof events[0].payload.attributes?.['duration_ms']).toBe('number');

    // POST mutation failure -> action + failure sharing the exact same correlationId
    events.length = 0;
    await expect(
      firstValueFrom(sut.request('knowledge.pullUpstream', { systemId: 'acme-billing' })),
    ).rejects.toThrow('Upstream unavailable');
    expect(events).toHaveLength(2);
    expect(events[0].payload.category).toBe('action');
    expect(events[1].payload.category).toBe('failure');
    expect(events[1].payload.severity).toBe('error');
    expect(events[0].correlationId).toBe(events[1].correlationId);
  });

  it('logs direct Tauri IPC commands without double-logging Transport commands', async () => {
    const events: Omit<DojoBusEvent<DojoLogRecord>, 'id' | 'timestamp'>[] = [];
    const fakeBus = {
      publish: <T>(evt: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>) => {
        if (evt.type === DOJO_EVENT_TOPICS.logRecord) {
          events.push(evt as Omit<DojoBusEvent<DojoLogRecord>, 'id' | 'timestamp'>);
        }
      },
      on: () => {},
    };
    const rawInvoke = vi.fn().mockResolvedValue({ ok: true });
    const wrapped = createLoggingInvoke(rawInvoke, fakeBus);

    // Transport command -> skipped by invoke wrapper (handled by LoggingTransport)
    await wrapped('knowledge_overview');
    await wrapped('knowledge_sidecar_url');
    expect(events).toHaveLength(0);

    // Direct desktop command -> logged with action + result under 'knowledge'
    await wrapped('knowledge_sync_workspace', { workspaceName: 'default' });
    expect(events).toHaveLength(2);
    expect(events[0].sourceModule).toBe('knowledge');
    expect(events[0].payload.category).toBe('action');
    expect(events[1].payload.category).toBe('result');
    expect(events[0].correlationId).toBe(events[1].correlationId);
  });

  it('logs direct HttpClient calls for external federated modules and attaches X-Correlation-Id without double-logging Transport calls', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([dojoHttpLoggingInterceptor])),
        provideHttpClientTesting(),
      ],
    });

    const http = TestBed.inject(HttpClient);
    const controller = TestBed.inject(HttpTestingController);
    const bus = TestBed.inject(ShellEventBusService);

    const logged: DojoBusEvent<DojoLogRecord>[] = [];
    const publishSpy = vi.spyOn(bus, 'publish').mockImplementation((evt) => {
      if (evt.type === DOJO_EVENT_TOPICS.logRecord) {
        logged.push({
          ...(evt as Omit<DojoBusEvent<DojoLogRecord>, 'id' | 'timestamp'>),
          id: `log-${logged.length + 1}`,
          timestamp: new Date().toISOString(),
        });
      }
    });

    // External module direct GET call -> automatically logged under 'orders' with X-Correlation-Id and stripped query
    const extPromise = firstValueFrom(http.get('/api/modules/orders/list?api_key=secret'));
    const extReq = controller.expectOne('/api/modules/orders/list?api_key=secret');
    const headerCorrId = extReq.request.headers.get('X-Correlation-Id');
    expect(headerCorrId).toBeTruthy();
    extReq.flush([{ id: 1 }]);
    await extPromise;

    expect(logged).toHaveLength(1);
    expect(logged[0].sourceModule).toBe('orders');
    expect(logged[0].correlationId).toBe(headerCorrId);
    expect(logged[0].payload.attributes?.['http.route']).toBe('/api/modules/orders/list');
    expect(logged[0].payload.attributes?.['http.status_code']).toBe(200);

    // Transport-marked call -> attaches provided X-Correlation-Id header, skips duplicate log
    logged.length = 0;
    const transportPromise = firstValueFrom(
      http.get('/api/modules/knowledge/overview', {
        context: new HttpContext()
          .set(SKIP_HTTP_ACTIVITY_LOG, true)
          .set(CORRELATION_ID_CONTEXT, 'corr-from-transport'),
      }),
    );
    const transportReq = controller.expectOne('/api/modules/knowledge/overview');
    expect(transportReq.request.headers.get('X-Correlation-Id')).toBe('corr-from-transport');
    transportReq.flush({ systems: [] });
    await transportPromise;

    expect(logged).toHaveLength(0);
    publishSpy.mockRestore();
    controller.verify();
  });
});
