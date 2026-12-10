import { DestroyRef, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { of } from 'rxjs';
import {
  DOJO_AUTH,
  DOJO_BRAND,
  DOJO_EVENT_BUS,
  DOJO_EVENT_TOPICS,
  DOJO_GATED_SAVE,
  DOJO_NAV,
  type DojoBusEvent,
  type DojoGateProposal,
} from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from '../brand/brand.testing';
import { ROUTES, type OperationName, type Req, type Res } from '../contracts';
import { PreferencesService } from '../preferences/preferences.service';
import { NormalizingTransport, Transport } from '../transport';
import { provideShellContract, ShellAuthService, ShellEventBusService, ShellNavService } from './index';

function fakeDestroyRef(): { destroyRef: DestroyRef; destroy: () => void } {
  const callbacks: (() => void)[] = [];
  const destroyRef = {
    destroyed: false,
    onDestroy(cb: () => void) {
      callbacks.push(cb);
      return () => {
        const index = callbacks.indexOf(cb);
        if (index >= 0) callbacks.splice(index, 1);
      };
    },
  } as unknown as DestroyRef;
  return {
    destroyRef,
    destroy: () => {
      for (const cb of [...callbacks]) cb();
    },
  };
}

describe('Shell contract (5 primitives)', () => {
  const submittedProposals: DojoGateProposal[] = [];

  beforeEach(async () => {
    submittedProposals.length = 0;
    localStorage.clear();

    const files: Record<string, unknown> = {
      'deployment/brand.json': sampleBrand(),
      'deployment/modules.json': sampleModules(),
    };

    @Injectable()
    class FakeWire extends Transport {
      request<K extends OperationName>(op: K, payload: Req<K>): ReturnType<Transport['request']> {
        if (op === 'gate.submit') {
          submittedProposals.push(payload as DojoGateProposal);
          return of({
            gateItemId: 'gate-42',
            status: 'awaiting_approval',
            submittedAt: '2026-12-04T00:00:00.000Z',
          } as Res<K>);
        }
        const path = ROUTES[op].path(payload);
        return of(files[path] as Res<K>);
      }
    }

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: Transport, useValue: new NormalizingTransport(new FakeWire()) },
        provideShellContract(),
      ],
    });
    await TestBed.inject(BrandService).load();
  });

  it('delivers exact, prefix-wildcard, and global events, isolates errors, and unsubscribes via DestroyRef', () => {
    const bus = TestBed.inject(DOJO_EVENT_BUS);
    const service = TestBed.inject(ShellEventBusService);
    const received: string[] = [];

    const scopeA = fakeDestroyRef();
    const scopeB = fakeDestroyRef();

    bus.on(
      'gate.*',
      (event: DojoBusEvent) => {
        received.push(`gate:${event.type}`);
      },
      scopeA.destroyRef,
    );
    bus.on(
      '*',
      () => {
        throw new Error('faulty module subscriber');
      },
      scopeA.destroyRef,
    );
    bus.on(
      'run.status.changed',
      (event: DojoBusEvent) => {
        received.push(`run:${event.type}`);
      },
      scopeB.destroyRef,
    );

    bus.publish({
      type: 'gate.decision.recorded',
      sourceModule: 'gate',
      payload: { approved: true },
      notification: { title: 'Approved', severity: 'success' },
    });
    bus.publish({ type: 'run.status.changed', sourceModule: 'runs', payload: { status: 'running' } });

    expect(received).toEqual(['gate:gate.decision.recorded', 'run:run.status.changed']);
    expect(service.unreadCount()).toBe(1);

    scopeA.destroy();
    bus.publish({ type: 'gate.checks.updated', sourceModule: 'gate', payload: {} });
    expect(received).toEqual(['gate:gate.decision.recorded', 'run:run.status.changed']);

    service.markAllRead();
    expect(service.unreadCount()).toBe(0);
    service.clear();
    expect(service.notifications()).toEqual([]);
  });

  it('exposes active brand, terms, theme, and module metadata through DOJO_BRAND', () => {
    const brand = TestBed.inject(DOJO_BRAND);
    const preferences = TestBed.inject(PreferencesService);

    expect(brand.product().name).toBe('Sample Desk');
    expect(brand.terms().gate).toBe('Review');
    expect(brand.theme()).toBe('light');
    expect(brand.moduleMeta('requests')()?.label).toBe('Requests');
    expect(brand.moduleMeta('unknown')()).toBeNull();

    preferences.setTheme('dark');
    expect(brand.theme()).toBe('dark');
  });

  it('routes typed navigation intents and updates page chrome through DOJO_NAV', async () => {
    const nav = TestBed.inject(DOJO_NAV);
    const navService = TestBed.inject(ShellNavService);
    const router = TestBed.inject(Router);
    const spy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    nav.setBreadcrumbs([{ label: 'Ticket #14' }]);
    nav.setCommandBar([{ id: 'draft', label: 'Draft reply', primary: true, execute: () => undefined }]);
    expect(navService.breadcrumbs().map((c) => c.label)).toEqual(['Ticket #14']);
    expect(navService.commandBar().map((a) => a.id)).toEqual(['draft']);

    await nav.navigate({ target: 'gate-item', id: 'gate-42' });
    await nav.navigate({ target: 'module', moduleId: 'requests', path: '/inbox/14' });
    expect(spy).toHaveBeenCalledWith(['/gate', 'gate-42']);
    expect(spy).toHaveBeenCalledWith(['/', 'requests', 'inbox', '14']);

    navService.resetPageChrome();
    expect(navService.breadcrumbs()).toEqual([]);
    expect(navService.commandBar()).toEqual([]);
  });

  it('exposes auth identity and scopes in BFF-first mode through DOJO_AUTH', async () => {
    const auth = TestBed.inject(DOJO_AUTH);
    const authService = TestBed.inject(ShellAuthService);

    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.hasScope('dojo.requests.read')).toBe(false);
    expect(await auth.getAccessToken()).toBeNull();

    authService.setUser({
      subject: 'user-1',
      displayName: 'Alex Rivera',
      email: 'alex@example.test',
      scopes: ['dojo.requests.read'],
    });
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.hasScope('dojo.requests.read')).toBe(true);
  });

  it('hydrates auth identity from /api/auth/me and reports whether the live host responded', async () => {
    const authService = TestBed.inject(ShellAuthService);
    // Default FakeWire returns undefined for auth.me, which normalizes to null while succeeding (live host).
    expect(await authService.hydrate()).toBe(true);
    expect(authService.user()).toBeNull();

    // When the transport errors (host-offline preview), hydrate returns false and leaves user null.
    const transport = TestBed.inject(Transport);
    const spy = vi.spyOn(transport, 'request').mockImplementation(() => {
      throw new Error('offline');
    });
    expect(await authService.hydrate()).toBe(false);
    expect(authService.user()).toBeNull();
    spy.mockRestore();
  });

  it('routes gated saves via jig transport and publishes a white-labelled notification through DOJO_GATED_SAVE', async () => {
    const gatedSave = TestBed.inject(DOJO_GATED_SAVE);
    const bus = TestBed.inject(ShellEventBusService);

    const proposal: DojoGateProposal = {
      moduleId: 'requests',
      resourceType: 'support.reply',
      resourceId: 'req-101',
      action: 'send',
      title: 'Reply to ticket #101',
      summary: 'Refund policy explanation drafted by assistant.',
      draftRef: 'draft-abc',
      draftHash: 'sha256:1234',
      preview: { format: 'markdown', content: 'We can process that refund today.' },
      idempotencyKey: 'idem-101',
    };

    const result = await gatedSave.submit(proposal);
    expect(result.gateItemId).toBe('gate-42');
    expect(submittedProposals).toHaveLength(1);

    const [notificationItem] = bus.notifications();
    expect(notificationItem?.eventType).toBe(DOJO_EVENT_TOPICS.gateSubmissionCreated);
    expect(notificationItem?.notification.detail).toContain('Review');
    expect(notificationItem?.notification.detail).not.toContain('Gate');
    expect(notificationItem?.notification.actionIntent).toEqual({ target: 'gate-item', id: 'gate-42' });
  });
});

describe('provideFakeDeployment compatibility', () => {
  it('still loads brands cleanly when combined with provideShellContract', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
      ],
    });
    await TestBed.inject(BrandService).load();
    expect(TestBed.inject(DOJO_BRAND).product().shortName).toBe('Sample');
  });
});
