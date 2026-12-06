import { TestBed } from '@angular/core/testing';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { of, throwError, type Observable } from 'rxjs';
import { Transport } from '../../../transport';
import type { CatalogUpstreamCheck, CatalogUpstreamConfig } from '../catalog.models';
import { CatalogOperations } from '../catalog.operations';
import { CatalogUpstream } from './catalog-upstream';
import { CatalogUpstreamViewModel } from './catalog-upstream.view-model';

type Request = (op: string, payload: unknown) => Observable<unknown>;

const standalone: Request = () => throwError(() => new Error('standalone preview'));

async function setup(request: Request = standalone) {
  TestBed.configureTestingModule({
    imports: [CatalogUpstream],
    providers: [
      provideModuleHarness({ brand: 'engineering' }),
      { provide: Transport, useValue: { request } },
    ],
  });
  // The catalog list read decides whether a live host answers, as it does on the page.
  await TestBed.inject(CatalogOperations).list();
  const fixture = TestBed.createComponent(CatalogUpstream);
  const vm = fixture.debugElement.injector.get(CatalogUpstreamViewModel);
  await vm.load();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, vm, root, harness: TestBed.inject(MODULE_HARNESS) };
}

describe('CatalogUpstream', () => {
  it('checks the sample upstream and pulls the ready changes straight into the catalog', async () => {
    const { fixture, vm, root, harness } = await setup();
    expect(root.textContent).toContain('GitHub sample-org/sample-agent-catalog at main');

    await vm.runCheck();
    fixture.detectChanges();
    expect(vm.rows().map((row) => [row.id, row.change, row.blocked === null])).toEqual([
      ['faq-finder', 'Admit', true],
      ['reply-drafter', 'Update', true],
      ['request-triager', 'Update', false],
    ]);
    expect(root.textContent).toContain('Pull 2 changes');
    expect(root.textContent).toContain('Not used: entries/draft-agent.json');

    await vm.pull();
    fixture.detectChanges();
    expect(vm.pulled()?.applied.map((item) => [item.id, item.action, item.version])).toEqual([
      ['faq-finder', 'admit', '1.0.0'],
      ['reply-drafter', 'update', '1.1.0'],
    ]);
    expect(vm.pulled()?.skipped.map((item) => item.id)).toEqual(['request-triager']);
    expect(
      harness.publishedEvents().some((event) => event.type === 'catalog.upstream.pulled'),
    ).toBe(true);

    const ops = TestBed.inject(CatalogOperations);
    const drafter = await ops.get('reply-drafter');
    expect(drafter?.status).toBe('admitted');
    expect(drafter?.entry?.version).toBe('1.1.0');
    expect(drafter?.pulls?.at(-1)?.hash).toBe('sha256:sample-reply-drafter-1.1.0');
    expect((await ops.get('faq-finder'))?.status).toBe('admitted');

    vm.openAgent('faq-finder');
    expect(harness.navigations()).toContainEqual({ target: 'catalog-agent', id: 'faq-finder' });

    await vm.runCheck();
    expect(vm.ready()).toBe(0);
  });

  it('asks for the field each kind of upstream needs before saving', async () => {
    const { vm } = await setup();
    vm.edit();
    vm.setType('folder');
    vm.upstreamForm.path().value.set('');
    await vm.save();
    expect(vm.upstreamForm.path().errors()[0]?.message).toBe(
      'Enter the folder that holds the upstream catalog.',
    );
    expect(vm.editing()).toBe(true);

    vm.upstreamForm.path().value.set('/home/me/agent-catalog');
    await vm.save();
    expect(vm.editing()).toBe(false);
    expect(vm.config()).toEqual({
      type: 'folder',
      path: '/home/me/agent-catalog',
      repository: null,
      ref: null,
      directory: null,
      tokenEnv: null,
    });
  });

  it('saves to and checks the live host, and shows its refusal', async () => {
    const calls: { op: string; payload: unknown }[] = [];
    const check: CatalogUpstreamCheck = {
      config: null,
      source: null,
      revision: null,
      changes: [],
      problems: [],
    };
    const request: Request = (op, payload) => {
      calls.push({ op, payload });
      switch (op) {
        case 'catalog.list':
          return of({ available: true, reason: null, entries: [] });
        case 'catalog.upstream':
          return of({ config: null });
        case 'catalog.saveUpstream':
          return of(payload as CatalogUpstreamConfig);
        case 'catalog.checkUpstream':
          return throwError(() => ({ message: 'The upstream could not be read: HTTP 404.' }));
        default:
          return of(check);
      }
    };
    const { fixture, vm, root } = await setup(request);
    expect(root.textContent).toContain('No upstream yet.');
    vm.edit();
    vm.upstreamForm.repository().value.set('acme/agent-catalog');
    vm.upstreamForm.directory().value.set('catalog');
    await vm.save();
    expect(calls.find((call) => call.op === 'catalog.saveUpstream')?.payload).toEqual({
      type: 'github',
      path: null,
      repository: 'acme/agent-catalog',
      ref: null,
      directory: 'catalog',
      tokenEnv: null,
    });
    await vm.runCheck();
    fixture.detectChanges();
    expect(root.textContent).toContain('The upstream could not be read: HTTP 404.');
  });
});
