import { TestBed } from '@angular/core/testing';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { throwError } from 'rxjs';
import { Transport } from '../../../transport';
import { KnowledgeWorkspace } from './knowledge-workspace';
import { KnowledgeWorkspaceViewModel } from './knowledge-workspace.view-model';

describe('KnowledgeWorkspace', () => {
  const failingTransport = {
    request: () => throwError(() => new Error('standalone preview')),
  };

  async function setup(brand: 'engineering' | 'support' = 'engineering') {
    TestBed.configureTestingModule({
      imports: [KnowledgeWorkspace],
      providers: [provideModuleHarness({ brand }), { provide: Transport, useValue: failingTransport }],
    });
    const fixture = TestBed.createComponent(KnowledgeWorkspace);
    const vm = fixture.debugElement.injector.get(KnowledgeWorkspaceViewModel);
    await vm.refresh();
    fixture.detectChanges();
    return { fixture, vm };
  }

  it('opens directly on Context Docs & Diagrams with compact header, rendered Markdown, and Mermaid SVG', async () => {
    const { fixture, vm } = await setup('engineering');
    expect(vm.activeTab()).toBe('docs');
    expect(vm.systems().length).toBe(2);
    expect(vm.outdatedSystems().length).toBe(1);
    expect(vm.activeDocEntry()?.file).toBe('overview.md');
    expect(vm.activeDocEntry()?.hasDiagram).toBe(true);

    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('header.knowledge-workspace__strip')).not.toBeNull();
    expect(root.querySelector('[data-markdown-doc]')).not.toBeNull();
    expect(root.querySelector('[data-mermaid-diagram] svg')).not.toBeNull();
    expect(root.textContent ?? '').toContain('Updated context available for download');
  });

  it('toggles Focus view to hide workspace chrome and doc rail and restores on exit', async () => {
    const { fixture, vm } = await setup('engineering');
    const root = fixture.nativeElement as HTMLElement;

    expect(vm.focusMode()).toBe(false);
    vm.toggleFocusMode();
    fixture.detectChanges();
    expect(vm.focusMode()).toBe(true);
    expect(root.querySelector('header.knowledge-workspace__strip')).toBeNull();
    expect(root.querySelector('nav[aria-label="System context documents"], [aria-label="System context documents"]')).toBeNull();

    vm.exitFocusMode();
    fixture.detectChanges();
    expect(vm.focusMode()).toBe(false);
    expect(root.querySelector('header.knowledge-workspace__strip')).not.toBeNull();
  });

  it('renders multiple systems, capabilities, known gaps, and screenshots in the Systems tab', async () => {
    const { fixture, vm } = await setup('engineering');
    vm.setActiveTab('systems');
    fixture.detectChanges();

    expect(vm.selectedDetail()?.current.screenshots.length).toBe(2);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Sample Billing Core');
    expect(text).toContain('Sample Claims Portal');
    expect(text).toContain('Captured UI screenshots');
  });

  it('toggles systems in the multi-system bundle and searches across systems', async () => {
    const { vm } = await setup('support');
    expect(vm.gateTerm()).toBe('Review');
    expect(vm.selectedBundleCount()).toBe(2);

    vm.toggleBundleSystem('acme-claims');
    expect(vm.selectedBundleCount()).toBe(1);
    expect(vm.isInBundle('acme-claims')).toBe(false);

    await vm.onSearchInput('refund');
    expect(vm.searchResult()?.totalHits).toBeGreaterThanOrEqual(2);
  });

  it('checks local workspace-manifest.json freshness and switches systems via landscape node selection', async () => {
    const { fixture, vm } = await setup('engineering');
    vm.loadSampleOutdatedManifest();
    await vm.checkLocalFreshness();
    expect(vm.freshnessResult()?.hasUpdates).toBe(true);
    expect(vm.freshnessResult()?.outdatedCount).toBe(1);

    vm.toggleRawMarkdown();
    fixture.detectChanges();
    expect(vm.showRawMarkdown()).toBe(true);

    await vm.onLandscapeNodeSelect({ nodeId: 'acme_claims', label: 'Sample Claims Portal (v1.0.0)' });
    fixture.detectChanges();
    expect(vm.selectedSystemId()).toBe('acme-claims');
    expect(vm.activeTab()).toBe('docs');
    expect(vm.showRawMarkdown()).toBe(false);
  });

  it('emits structured knowledge activity logs on refresh, tab switch, focus view, and freshness checks', async () => {
    const { vm } = await setup('engineering');
    const harness = TestBed.inject(MODULE_HARNESS);

    vm.setActiveTab('systems');
    vm.setActiveTab('docs');
    vm.toggleFocusMode();
    vm.loadSampleOutdatedManifest();
    await vm.checkLocalFreshness();

    const kbLogs = harness.logs().filter((entry) => entry.sourceModule === 'knowledge');
    expect(kbLogs.some((e) => e.payload.body === 'Refresh knowledge catalog completed')).toBe(true);
    expect(kbLogs.some((e) => e.payload.body === 'Switched view to systems')).toBe(true);
    expect(kbLogs.some((e) => e.payload.body === 'Entered focus view')).toBe(true);
    expect(kbLogs.some((e) => e.payload.body === 'Check local workspace freshness completed')).toBe(true);
  });
});
