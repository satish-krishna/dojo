import { DestroyRef, Injectable, computed, signal } from '@angular/core';
import type { DojoBusEvent, DojoEventBusPort, DojoNotification } from '@satish-krishna/dojo-shell-contract';

/** One notification rendered in the shell's notifications flyout (the visible face of the event bus). */
export interface ShellNotificationItem {
  readonly id: string;
  readonly eventType: string;
  readonly sourceModule: string;
  readonly timestamp: string;
  readonly read: boolean;
  readonly notification: DojoNotification;
}

interface Subscription {
  readonly pattern: string;
  readonly handler: (event: DojoBusEvent<unknown>) => void;
}

const MAX_NOTIFICATIONS = 100;

/**
 * In-app event bus (`DOJO_EVENT_BUS`): scoped pub/sub coordination between the shell and federated modules, backed by
 * signals for the notifications flyout. Listeners automatically unsubscribe via `DestroyRef`.
 */
@Injectable({ providedIn: 'root' })
export class ShellEventBusService implements DojoEventBusPort {
  private readonly subscriptions = new Set<Subscription>();
  private readonly feed = signal<readonly ShellNotificationItem[]>([]);
  private sequence = 0;

  readonly notifications = this.feed.asReadonly();
  readonly unreadCount = computed(() => this.feed().filter((item) => !item.read).length);

  publish<T>(event: Omit<DojoBusEvent<T>, 'id' | 'timestamp'>): void {
    const id = `evt-${++this.sequence}`;
    const timestamp = new Date().toISOString();
    const envelope: DojoBusEvent<T> = { ...event, id, timestamp };

    if (envelope.notification) {
      const item: ShellNotificationItem = {
        id,
        eventType: envelope.type,
        sourceModule: envelope.sourceModule,
        timestamp,
        read: false,
        notification: envelope.notification,
      };
      this.feed.update((items) => [item, ...items].slice(0, MAX_NOTIFICATIONS));
    }

    for (const sub of [...this.subscriptions]) {
      if (!matchesPattern(sub.pattern, envelope.type)) continue;
      try {
        sub.handler(envelope as DojoBusEvent<unknown>);
      } catch {
        // Isolate subscriber faults so one failing module never disrupts the shell or other subscribers.
      }
    }
  }

  on<T = unknown>(
    typePattern: string,
    handler: (event: DojoBusEvent<T>) => void,
    destroyRef: DestroyRef,
  ): void {
    const entry: Subscription = {
      pattern: typePattern,
      handler: handler as (event: DojoBusEvent<unknown>) => void,
    };
    this.subscriptions.add(entry);
    destroyRef.onDestroy(() => {
      this.subscriptions.delete(entry);
    });
  }

  markRead(id: string): void {
    this.feed.update((items) => items.map((item) => (item.id === id ? { ...item, read: true } : item)));
  }

  markAllRead(): void {
    this.feed.update((items) => items.map((item) => (item.read ? item : { ...item, read: true })));
  }

  dismiss(id: string): void {
    this.feed.update((items) => items.filter((item) => item.id !== id));
  }

  clear(): void {
    this.feed.set([]);
  }
}

function matchesPattern(pattern: string, type: string): boolean {
  if (pattern === '*') return true;
  if (pattern.endsWith('.*')) {
    const prefix = pattern.slice(0, -1);
    return type.startsWith(prefix);
  }
  return pattern === type;
}
