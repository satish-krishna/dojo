import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { SeverityNumber } from '@opentelemetry/api';
import type { LogRecordProcessor, ReadWriteLogRecord } from '@opentelemetry/sdk-logs';
import { DOJO_EVENT_BUS, createDojoLogger } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from '../brand/brand.testing';
import { provideShellContract, ShellAuthService } from '../shell-contract';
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
});
