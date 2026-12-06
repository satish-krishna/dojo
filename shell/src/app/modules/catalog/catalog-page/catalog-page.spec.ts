import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { of, throwError, type Observable } from 'rxjs';
import type { CatalogListResponse } from '../catalog.models';
import { CatalogOperations } from '../catalog.operations';
import { SAMPLE_CATALOG_ENTRIES } from '../catalog.sample-fallback';
import { Transport } from '../../../transport';
import { CatalogPage } from './catalog-page';
import { CatalogPageViewModel } from './catalog-page.view-model';

type Request = (op: string, payload: unknown) => Observable<unknown>;

const standalone: Request = () => throwError(() => new Error('standalone preview'));

async function setup(options: { itemId?: string | null; request?: Request } = {}) {
  TestBed.configureTestingModule({
    imports: [CatalogPage],
    providers: [
      provideModuleHarness({ brand: 'engineering' }),
      { provide: Transport, useValue: { request: options.request ?? standalone } },
      {
        provide: ActivatedRoute,
        useValue: {
          paramMap: of(convertToParamMap(options.itemId ? { itemId: options.itemId } : {})),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(CatalogPage);
  const vm = fixture.debugElement.injector.get(CatalogPageViewModel);
  await vm.refresh();
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  const root = fixture.nativeElement as HTMLElement;
  return { fixture, vm, root, harness: TestBed.inject(MODULE_HARNESS) };
}

describe('CatalogPage', () => {
  it('lists the sample agents and filters to the ones waiting on a decision', async () => {
    const { fixture, vm, root } = await setup();
    expect(vm.isLiveHost()).toBe(false);
    expect(root.textContent).toContain('Sample fixture mode');
    expect(vm.rows().map((row) => row.id)).toEqual([
      'order-lookup',
      'reply-drafter',
      'request-triager',
      'survey-summariser',
    ]);
    expect(vm.rows().find((row) => row.id === 'reply-drafter')?.madeOf).toBe(
      '2 skills, 2 MCP servers',
    );

    vm.setFilter('waiting');
    fixture.detectChanges();
    expect(vm.rows().map((row) => row.id)).toEqual(['order-lookup', 'request-triager']);
    expect(root.textContent).not.toContain('Survey summariser');
  });

  it('opens an agent through the navigation port', async () => {
    const { vm, harness } = await setup();
    vm.open('reply-drafter');
    expect(harness.navigations()).toContainEqual({ target: 'catalog-agent', id: 'reply-drafter' });
  });

  it('shows what an agent is made of, with each server tool allowlist and env names', async () => {
    const { root, harness } = await setup({ itemId: 'reply-drafter' });
    expect(harness.breadcrumbs()).toEqual([{ label: 'Reply drafter (sample)' }]);
    expect(root.textContent).toContain('draft-reply');
    expect(root.textContent).toContain('sample-repo/skills/cite-knowledge@v1.0.0');
    expect(root.textContent).toContain('read_article');
    expect(root.textContent).toContain('SAMPLE_TICKETS_TOKEN');
    expect(root.textContent).not.toContain('Waiting for a decision');
  });

  it('shows the pending change and the history, and opens a Gate item from either', async () => {
    const { vm, root, harness } = await setup({ itemId: 'request-triager' });
    expect(root.textContent).toContain('Waiting for a decision');
    expect(root.textContent).toContain('version 1.2.0');
    expect(vm.history().map((row) => row.gateItemId)).toEqual([
      'sample-catalog-7',
      'sample-catalog-4',
      'sample-catalog-3',
      'sample-catalog-2',
    ]);
    expect(root.textContent).toContain('close_request, which this agent must never call');

    vm.openGateItem('sample-catalog-7');
    expect(harness.navigations()).toContainEqual({ target: 'gate-item', id: 'sample-catalog-7' });
  });

  it('shows a change pulled from the upstream in the history, with the file it came from', async () => {
    const { fixture, vm, root } = await setup({ itemId: 'reply-drafter' });
    const ops = TestBed.inject(CatalogOperations);
    await ops.pullUpstream();
    await vm.refresh();
    fixture.detectChanges();
    const [pulled, admitted] = vm.history();
    expect(pulled.gateItemId).toBeNull();
    expect(pulled.title).toBe('Updated from the upstream, version 1.1.0');
    expect(pulled.pull?.hash).toBe('sha256:sample-reply-drafter-1.1.0');
    expect(admitted.gateItemId).toBe('sample-catalog-1');
    expect(root.textContent).toContain('Upstream file at 5a3c9e1d2b7f');
    expect(root.textContent).toContain('From github:sample-org/sample-agent-catalog@main');
  });

  it('describes a proposed agent from its pending entry until it is admitted', async () => {
    const { vm, root } = await setup({ itemId: 'order-lookup' });
    expect(vm.showsProposal()).toBe(true);
    expect(root.textContent).toContain('Not admitted yet');
    expect(root.textContent).toContain('track_parcel');
    expect(root.textContent).toContain('No skills.');
  });

  it('reads the live host and asks the Gate for the agent history by its parent entity', async () => {
    const calls: { op: string; payload: unknown }[] = [];
    const live: CatalogListResponse = {
      available: true,
      reason: null,
      entries: SAMPLE_CATALOG_ENTRIES.filter((entry) => entry.id === 'reply-drafter'),
    };
    const request: Request = (op, payload) => {
      calls.push({ op, payload });
      return of(op === 'catalog.list' ? live : []);
    };
    const { vm } = await setup({ itemId: 'reply-drafter', request });
    expect(vm.isLiveHost()).toBe(true);
    expect(calls).toContainEqual({
      op: 'catalog.history',
      payload: { parentId: 'dojo-catalog-reply-drafter' },
    });
  });

  it('says when the host has no catalog folder', async () => {
    const request: Request = () =>
      of({ available: false, reason: 'Host:AgentCatalog:Path is not set.', entries: [] });
    const { root } = await setup({ request });
    expect(root.textContent).toContain('is not set up');
    expect(root.textContent).toContain('Host:AgentCatalog:Path is not set.');
  });

  it('offers the changes each status allows, and none while a change waits', async () => {
    const admitted = await setup({ itemId: 'reply-drafter' });
    expect(admitted.vm.proposalOptions().map((option) => option.action)).toEqual([
      'update',
      'retire',
    ]);
    TestBed.resetTestingModule();
    const retired = await setup({ itemId: 'survey-summariser' });
    expect(retired.vm.proposalOptions().map((option) => option.action)).toEqual(['admit']);
    TestBed.resetTestingModule();
    const waiting = await setup({ itemId: 'request-triager' });
    expect(waiting.vm.proposalOptions()).toEqual([]);
  });

  it('proposes an update from the agent page and links the new Gate item', async () => {
    const { fixture, vm, root, harness } = await setup({ itemId: 'reply-drafter' });
    vm.propose('update');
    fixture.detectChanges();
    expect(root.textContent).toContain('Entry (JSON)');
    const entry = JSON.parse(vm.proposalForm.entryJson().value()) as { version: string };
    expect(entry.version).toBe('1.0.0');
    vm.proposalForm.entryJson().value.set(JSON.stringify({ ...entry, version: '1.1.0' }));
    vm.proposalForm.evidence().value.set('evals | Reply eval run | https://example.com/evals/1');

    await vm.sendProposal();
    fixture.detectChanges();
    expect(vm.composing()).toBeNull();
    expect(vm.selected()?.status).toBe('change_pending');
    expect(vm.pending()?.headline).toBe('Update to version 1.1.0.');
    expect(vm.history()[0].badge).toBe('Waiting');
    expect(root.textContent).toContain('It waits there for a decision.');

    vm.openGateItem(vm.sentGateItemId() ?? '');
    expect(harness.navigations()).toContainEqual({
      target: 'gate-item',
      id: vm.history()[0].gateItemId,
    });
  });

  it('asks why before proposing a retirement', async () => {
    const { vm } = await setup({ itemId: 'reply-drafter' });
    vm.propose('retire');
    await vm.sendProposal();
    expect(
      vm.proposalForm
        .note()
        .errors()
        .map((err) => err.message),
    ).toContain('Say why the agent is being retired.');
    expect(vm.selected()?.status).toBe('admitted');

    vm.proposalForm.note().value.set('Replaced by a newer agent.');
    await vm.sendProposal();
    expect(vm.selected()?.status).toBe('change_pending');
    expect(vm.pending()?.headline).toBe('Retire from the catalog.');
  });

  it('refuses an entry that is not JSON or names no skill or server', async () => {
    const { vm } = await setup({ itemId: 'reply-drafter' });
    vm.propose('update');
    vm.proposalForm.entryJson().value.set('{ not json');
    await vm.sendProposal();
    expect(vm.proposalForm.entryJson().errors()[0]?.message).toBe(
      'The entry must be a JSON object.',
    );
    vm.proposalForm
      .entryJson()
      .value.set(JSON.stringify({ id: 'reply-drafter', skills: [], mcpServers: [] }));
    await vm.sendProposal();
    expect(vm.proposalForm.entryJson().errors()[0]?.message).toBe(
      'An agent is made of at least one skill or MCP server.',
    );
    vm.proposalForm.evidence().value.set('evals');
    await vm.sendProposal();
    expect(vm.proposalForm.evidence().errors().length).toBe(1);
    expect(vm.selected()?.status).toBe('admitted');
  });

  it('proposes a new agent from the list and opens its page', async () => {
    const { vm, harness } = await setup();
    vm.proposeNewAgent();
    expect(vm.composerTitle()).toBe('Propose a new agent');
    await vm.sendProposal();
    expect(harness.navigations()).toContainEqual({ target: 'catalog-agent', id: 'new-agent' });
    expect(vm.rows().find((row) => row.id === 'new-agent')?.status).toBe('proposed');
  });

  it('sends the proposal to the live host and shows its refusal', async () => {
    const calls: { op: string; payload: unknown }[] = [];
    const live: CatalogListResponse = {
      available: true,
      reason: null,
      entries: SAMPLE_CATALOG_ENTRIES.filter((entry) => entry.id === 'reply-drafter'),
    };
    const request: Request = (op, payload) => {
      calls.push({ op, payload });
      if (op === 'catalog.propose')
        return throwError(() => ({ message: 'The entry is identical to the one in the catalog.' }));
      return of(op === 'catalog.list' ? live : []);
    };
    const { vm } = await setup({ itemId: 'reply-drafter', request });
    vm.propose('update');
    vm.proposalForm.evidence().value.set('owner-signoff | Signed off by the owner');
    await vm.sendProposal();
    const sent = calls.find((call) => call.op === 'catalog.propose')?.payload as {
      entryId: string;
      action: string;
      evidence: { kind: string; label: string; uri: string | null }[];
    };
    expect(sent.entryId).toBe('reply-drafter');
    expect(sent.action).toBe('update');
    expect(sent.evidence).toEqual([
      {
        kind: 'owner-signoff',
        label: 'Signed off by the owner',
        uri: null,
        hash: null,
        summary: null,
      },
    ]);
    expect(vm.proposalError()).toBe('The entry is identical to the one in the catalog.');
    expect(vm.composing()).toBe('update');
  });
});
