import { TestBed } from '@angular/core/testing';
import { DOJO_EVENT_TOPICS } from '@satish-krishna/dojo-shell-contract';
import {
  EVENT_SOURCE_FACTORY,
  ShellEventBusService,
  ShellEventRelayService,
  type MinimalEventSource,
} from './index';

describe('ShellEventRelayService', () => {
  it('bridges SSE frames from /api/events into ShellEventBusService and closes on disconnect', () => {
    let closed = false;
    const fakeSource: MinimalEventSource = {
      onmessage: null,
      onerror: null,
      close: () => {
        closed = true;
      },
    };

    TestBed.configureTestingModule({
      providers: [{ provide: EVENT_SOURCE_FACTORY, useValue: () => fakeSource }],
    });

    const relay = TestBed.inject(ShellEventRelayService);
    const bus = TestBed.inject(ShellEventBusService);

    relay.connect('/api/events');
    fakeSource.onmessage?.(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: DOJO_EVENT_TOPICS.gateDecisionRecorded,
          sourceModule: 'gate',
          payload: { gateItemId: 'gate-9', approved: true },
          notification: {
            title: 'Reply to ticket #101',
            detail: 'Alex Rivera approved in Review.',
            severity: 'success',
            actionIntent: { target: 'gate-item', id: 'gate-9' },
          },
        }),
      }),
    );

    expect(bus.notifications()).toHaveLength(1);
    expect(bus.notifications()[0]?.eventType).toBe(DOJO_EVENT_TOPICS.gateDecisionRecorded);
    expect(bus.notifications()[0]?.notification.detail).toBe('Alex Rivera approved in Review.');

    // Malformed payloads are ignored safely.
    fakeSource.onmessage?.(new MessageEvent('message', { data: 'not-json' }));
    expect(bus.notifications()).toHaveLength(1);

    relay.disconnect();
    expect(closed).toBe(true);
  });
});
