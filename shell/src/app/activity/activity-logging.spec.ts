import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { SeverityNumber } from '@opentelemetry/api';
import type { LogRecordProcessor, ReadWriteLogRecord } from '@opentelemetry/sdk-logs';
import {
  DOJO_EVENT_BUS,
  createDojoLogger,
  describeErrorMessage,
  describeErrorType,
} from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from '../brand/brand.testing';
import { provideShellContract, ShellAuthService, ShellNavService } from '../shell-contract';
import {
  ACTIVITY_LOG_STORE,
  DOJO_OTEL_LOG_PROCESSORS,
  OtelActivityLoggerService,
  provideActivityLogging,
} from './index';

describe('OpenTelemetry in-process activity logger', () => {
  it('captures module actions, results, and failures published on DOJO_EVENT_BUS via OTel LoggerProvider', async () => {
    const sinkRecords: ReadWriteLogRecord[] = [];
    const customOtelSink: LogRecordProcessor = {
      onEmit: (record) => sinkRecords.push(record),
      forceFlush: () => Promise.resolve(),
      shutdown: () => Promise.resolve(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
        provideActivityLogging(),
        { provide: DOJO_OTEL_LOG_PROCESSORS, useValue: [customOtelSink] },
      ],
    });

    await TestBed.inject(BrandService).load();
    const loggerService = TestBed.inject(OtelActivityLoggerService);
    loggerService.start();
    TestBed.inject(ShellAuthService).setUser({
      subject: 'user-alex',
      displayName: 'Alex Rivera',
      email: 'alex@example.test',
      scopes: ['dojo.requests.read'],
    });

    const bus = TestBed.inject(DOJO_EVENT_BUS);
    const store = TestBed.inject(ACTIVITY_LOG_STORE);
    const logger = createDojoLogger(bus, 'requests');

    logger.action('Opened customer ticket #101', { 'ticket.id': '101' });
    logger.result('Drafted reply for ticket #101', { 'draft.tokens': 142 });
    logger.failure('Failed to reach upstream CRM', new Error('503 Service Unavailable'), { 'http.status': 503 });

    await loggerService.whenReady();

    const entries = store.entries();
    expect(entries).toHaveLength(3);

    // Newest first, with OTel severity numbers and semantic attributes.
    expect(entries[0]).toMatchObject({
      severity: 'error',
      severityNumber: SeverityNumber.ERROR,
      severityText: 'ERROR',
      category: 'failure',
      sourceModule: 'requests',
      body: 'Failed to reach upstream CRM',
      attributes: {
        'enduser.id': 'user-alex',
        'http.status': '503',
        'exception.message': '503 Service Unavailable',
        'exception.type': 'Error',
      },
    });
    expect(entries[1]).toMatchObject({ category: 'result', sourceModule: 'requests' });
    expect(entries[2]).toMatchObject({ category: 'action', sourceModule: 'requests' });

    // Future OTLP sink receives the exact same OTel log records via DOJO_OTEL_LOG_PROCESSORS.
    expect(sinkRecords).toHaveLength(3);
    expect(sinkRecords[0]?.resource.attributes['service.name']).toBe('sample');

    // Query filtering and in-session clear work through the abstracted store.
    expect(store.query({ severity: 'error' })).toHaveLength(1);
    expect(store.query({ category: 'action', search: 'ticket #101' })).toHaveLength(1);

    store.clear();
    expect(store.entries()).toEqual([]);
  });

  it('tracks correlated action/result/failure timing via logger.track() and automatically logs route and command bar actions', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'knowledge', children: [] },
          { path: 'activity', children: [] },
        ]),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
        provideActivityLogging(),
      ],
    });

    await TestBed.inject(BrandService).load();
    const loggerService = TestBed.inject(OtelActivityLoggerService);
    loggerService.start();

    const bus = TestBed.inject(DOJO_EVENT_BUS);
    const store = TestBed.inject(ACTIVITY_LOG_STORE);
    const logger = createDojoLogger(bus, 'knowledge');

    const computedValue = await logger.track('Sync workspace', async () => Promise.resolve(42), {
      'kb.workspace': 'default',
    });
    expect(computedValue).toBe(42);

    await expect(
      logger.track('Pull upstream', async () => Promise.reject(new Error('404 Not Found')), {
        'kb.system_id': 'acme-billing',
      }),
    ).rejects.toThrow('404 Not Found');

    // Automatic route navigation logging (skips /activity itself).
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/knowledge');
    await router.navigateByUrl('/activity');

    // Automatic DOJO_NAV command bar logging.
    const nav = TestBed.inject(ShellNavService);
    let clicked = false;
    nav.setCommandBar([{ id: 'kb-refresh', label: 'Refresh', execute: () => (clicked = true) }]);
    nav.commandBar()[0]?.execute();
    expect(clicked).toBe(true);

    await loggerService.whenReady();

    const entries = store.entries();
    const syncEntries = entries.filter((e) => e.body.startsWith('Sync workspace'));
    expect(syncEntries).toHaveLength(2);
    expect(syncEntries[0].correlationId).toBeTruthy();
    expect(syncEntries[0].correlationId).toBe(syncEntries[1].correlationId);
    expect(syncEntries[0].attributes['duration_ms']).toBeDefined();

    const pullFail = entries.find((e) => e.body === 'Pull upstream failed');
    expect(pullFail).toMatchObject({
      severity: 'error',
      category: 'failure',
      sourceModule: 'knowledge',
      attributes: { 'exception.message': '404 Not Found', 'kb.system_id': 'acme-billing' },
    });

    expect(entries.some((e) => e.sourceModule === 'knowledge' && e.attributes['ui.route'] === '/knowledge')).toBe(true);
    expect(entries.some((e) => e.attributes['ui.route'] === '/activity')).toBe(false);
    expect(entries.some((e) => e.body === 'Executed command "Refresh"' && e.attributes['ui.command_id'] === 'kb-refresh')).toBe(true);
  });

  it('writes the message of a normalized app error, never [object Object]', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
        provideActivityLogging(),
      ],
    });
    await TestBed.inject(BrandService).load();
    const loggerService = TestBed.inject(OtelActivityLoggerService);
    loggerService.start();
    const store = TestBed.inject(ACTIVITY_LOG_STORE);
    const logger = createDojoLogger(TestBed.inject(DOJO_EVENT_BUS), 'requests');

    // The shape NormalizingTransport throws: a plain object, not an Error.
    logger.failure('GET catalog.list failed', {
      kind: 'network',
      message: 'The host could not be reached.',
      operation: 'catalog.list',
      status: 0,
    });
    await loggerService.whenReady();

    const failure = store.entries().find((e) => e.body === 'GET catalog.list failed');
    expect(failure?.attributes['exception.message']).toBe('The host could not be reached.');
    expect(failure?.attributes['exception.type']).toBe('network');
  });

  it('describes errors of every shape', () => {
    expect(describeErrorMessage(new TypeError('bad input'))).toBe('bad input');
    expect(describeErrorType(new TypeError('bad input'))).toBe('TypeError');
    expect(describeErrorMessage('plain text')).toBe('plain text');
    expect(describeErrorType('plain text')).toBeUndefined();
    expect(describeErrorMessage({ code: 7 })).toBe('{"code":7}');
    const circular: Record<string, unknown> = {};
    circular['self'] = circular;
    expect(describeErrorMessage(circular)).toBe('[object Object]');
    expect(describeErrorMessage(undefined)).toBe('undefined');
  });
});
