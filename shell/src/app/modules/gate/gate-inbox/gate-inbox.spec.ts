import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { DOJO_EVENT_BUS, DOJO_EVENT_TOPICS } from '@satish-krishna/dojo-shell-contract';
import { of, throwError, type Observable } from 'rxjs';
import type { GateItem } from '../gate.models';
import { SAMPLE_GATE_ITEMS } from '../gate.sample-fallback';
import { Transport } from '../../../transport';
import { GateInbox } from './gate-inbox';
import { GateInboxViewModel } from './gate-inbox.view-model';

type Request = (op: string, payload: unknown) => Observable<unknown>;

const standalone: Request = () => throwError(() => new Error('standalone preview'));

async function setup(options: { itemId?: string | null; brand?: 'engineering' | 'support'; request?: Request } = {}) {
  TestBed.configureTestingModule({
    imports: [GateInbox],
    providers: [
      provideModuleHarness({ brand: options.brand ?? 'engineering' }),
      { provide: Transport, useValue: { request: options.request ?? standalone } },
      {
        provide: ActivatedRoute,
        useValue: { paramMap: of(convertToParamMap(options.itemId ? { itemId: options.itemId } : {})) },
      },
    ],
  });
  const fixture = TestBed.createComponent(GateInbox);
  const vm = fixture.debugElement.injector.get(GateInboxViewModel);
  await vm.refresh();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, vm, root, harness: TestBed.inject(MODULE_HARNESS) };
}

describe('GateInbox', () => {
  it('lists waiting proposals from the sample fixtures and filters to decided ones', async () => {
    const { fixture, vm, root } = await setup();
    expect(vm.isLiveHost()).toBe(false);
    expect(vm.waitingCount()).toBe(2);
    expect(vm.filters()[1].label).toBe('Decided (1)');
    expect(root.textContent).toContain('Sample fixture mode');
    expect(root.textContent).toContain('Reply to request 1042 about a late delivery');
    expect(root.textContent).not.toContain('Raise the escalation threshold');

    vm.setFilter('decided');
    fixture.detectChanges();
    expect(root.textContent).toContain('Raise the escalation threshold');
    expect(root.textContent).not.toContain('Reply to request 1042');
  });

  it('opens an item through the navigation port rather than a hard-coded URL', async () => {
    const { vm, harness } = await setup();
    vm.open('sample-gate-2');
    expect(harness.navigations()).toContainEqual({ target: 'gate-item', id: 'sample-gate-2' });
  });

  it('renders each preview format, the audit trail and a breadcrumb for the selected item', async () => {
    const markdown = await setup({ itemId: 'sample-gate-3' });
    expect(markdown.root.querySelector('[data-markdown-doc]')).not.toBeNull();
    expect(markdown.root.textContent).toContain('Audit trail');
    expect(markdown.harness.breadcrumbs()).toEqual([{ label: 'Reply to request 1042 about a late delivery' }]);
    TestBed.resetTestingModule();

    const diff = await setup({ itemId: 'sample-gate-2' });
    expect(diff.vm.previewDiff()?.filter((line) => line.kind === 'added').length).toBe(2);
    expect(diff.root.textContent).toContain('Removed');
    TestBed.resetTestingModule();

    const pairs = await setup({ itemId: 'sample-gate-1' });
    expect(pairs.vm.previewPairs()).toContainEqual({ key: 'to', value: '4 hours' });
    expect(pairs.root.textContent).toContain('Change applied');
    expect(pairs.root.textContent).toContain('Fine for the pilot');
    expect(pairs.root.querySelector('button[aria-label^="Approve"]')).toBeNull();
  });

  it('refuses a decline without a comment and records an approval with one', async () => {
    const { fixture, vm, root } = await setup({ itemId: 'sample-gate-3' });

    await vm.decline();
    fixture.detectChanges();
    expect(vm.selected()?.status).toBe('awaiting_approval');
    expect(root.textContent).toContain('Say why you are declining');

    vm.decisionForm.comment().value.set('Looks right.');
    await vm.approve();
    fixture.detectChanges();
    expect(vm.selected()?.status).toBe('approved');
    expect(vm.selected()?.auditTrail.at(-1)).toMatchObject({ event: 'approved', detail: 'Looks right.' });
    expect(root.querySelector('button[aria-label^="Approve"]')).toBeNull();
  });

  it('uses the brand terms of the active deployment', async () => {
    const { vm, root } = await setup({ brand: 'support' });
    expect(vm.moduleLabel()).toBe('Reviews');
    expect(root.textContent).toContain('Reviews inbox');
    expect(root.textContent).toContain('named Reviewer');
  });

  describe('against a live host', () => {
    const live = SAMPLE_GATE_ITEMS[0];

    function liveRequest(state: { items: GateItem[]; decide?: () => Observable<unknown> }): Request {
      return (op) => {
        if (op === 'gate.list') return of(state.items);
        if (op === 'gate.decide' && state.decide) return state.decide();
        return throwError(() => new Error(`unexpected ${op}`));
      };
    }

    it('keeps the buttons off until a person is signed in, and shows the host refusal', async () => {
      const { fixture, vm, root, harness } = await setup({
        itemId: live.gateItemId,
        request: liveRequest({
          items: [live],
          decide: () => throwError(() => ({ kind: 'unexpected', status: 403, message: 'refused' })),
        }),
      });
      expect(vm.isLiveHost()).toBe(true);
      expect(root.textContent).not.toContain('Sample fixture mode');

      harness.setUser(null);
      fixture.detectChanges();
      expect(vm.canDecide()).toBe(false);
      expect(root.textContent).toContain('Sign in to decide');

      harness.setUser({ subject: 'u1', displayName: 'Test Person', email: 'p@example.test', scopes: [] });
      fixture.detectChanges();
      expect(vm.canDecide()).toBe(true);
      await vm.approve();
      fixture.detectChanges();
      expect(root.textContent).toContain('Only a signed-in person can record this decision');
    });

    it('refreshes when a gate event arrives on the bus', async () => {
      const state = { items: [] as GateItem[] };
      const { vm } = await setup({ request: liveRequest(state) });
      expect(vm.totalCount()).toBe(0);

      state.items = [live];
      TestBed.inject(DOJO_EVENT_BUS).publish({
        type: DOJO_EVENT_TOPICS.gateSubmissionCreated,
        sourceModule: 'requests',
        payload: { gateItemId: live.gateItemId },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(vm.totalCount()).toBe(1);
    });
  });
});
