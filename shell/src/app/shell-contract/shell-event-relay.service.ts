import { DestroyRef, Injectable, InjectionToken, inject } from '@angular/core';
import type { DojoNotification } from '@satish-krishna/dojo-shell-contract';
import { ShellEventBusService } from './shell-event-bus.service';

export interface MinimalEventSource {
  onmessage: ((event: MessageEvent<string>) => void) | null;
  onerror: ((event: Event) => void) | null;
  close(): void;
  /** Listens for a named event (`event: <name>` frames), as `EventSource.addEventListener` does. */
  addEventListener?(type: string, listener: () => void): void;
}

export type EventSourceFactory = (url: string) => MinimalEventSource;

export const EVENT_SOURCE_FACTORY = new InjectionToken<EventSourceFactory>('EVENT_SOURCE_FACTORY', {
  providedIn: 'root',
  factory: () => (url: string) => new EventSource(url),
});

interface IncomingServerEvent {
  type?: unknown;
  sourceModule?: unknown;
  correlationId?: unknown;
  payload?: unknown;
  notification?: DojoNotification;
}

/**
 * Bridges Server-Sent Events from the `.NET` Dojo host (`/api/events`) into the browser's `DOJO_EVENT_BUS`, so
 * asynchronous Gate approvals and run updates surface live in active modules and the notifications flyout.
 */
@Injectable({ providedIn: 'root' })
export class ShellEventRelayService {
  private readonly bus = inject(ShellEventBusService);
  private readonly factory = inject(EVENT_SOURCE_FACTORY);
  private source: MinimalEventSource | null = null;

  connect(url: string, destroyRef?: DestroyRef): void {
    this.disconnect();
    const source = this.factory(url);
    source.onmessage = (message) => {
      this.handleRawMessage(message.data);
    };
    source.onerror = () => {
      // Browser EventSource handles backoff retries; keep UI unaffected when running without a live host.
    };
    this.source = source;
    destroyRef?.onDestroy(() => this.disconnect());
  }

  disconnect(): void {
    if (this.source) {
      this.source.close();
      this.source = null;
    }
  }

  private handleRawMessage(raw: string): void {
    try {
      const parsed = JSON.parse(raw) as IncomingServerEvent;
      if (typeof parsed.type !== 'string' || typeof parsed.sourceModule !== 'string') return;
      this.bus.publish({
        type: parsed.type,
        sourceModule: parsed.sourceModule,
        ...(typeof parsed.correlationId === 'string' ? { correlationId: parsed.correlationId } : {}),
        payload: parsed.payload ?? null,
        ...(parsed.notification ? { notification: parsed.notification } : {}),
      });
    } catch {
      // Ignore malformed SSE frames rather than disrupting the console.
    }
  }
}
