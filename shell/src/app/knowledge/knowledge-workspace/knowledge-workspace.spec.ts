import { TestBed } from '@angular/core/testing';
import { provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { throwError } from 'rxjs';
import { Transport } from '../../transport';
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

  it('renders multiple systems, update-available banner, capabilities, known gaps, and screenshots', async () => {
    const { fixture, vm } = await setup('engineering');
    expect(vm.systems().length).toBe(2);
    expect(vm.outdatedSystems().length).toBe(1);
    expect(vm.selectedDetail()?.current.screenshots.length).toBe(2);

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Updated context available for download');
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

  it('checks local workspace-manifest.json freshness and flags outdated copies', async () => {
    const { vm } = await setup('engineering');
    vm.loadSampleOutdatedManifest();
    await vm.checkLocalFreshness();
    expect(vm.freshnessResult()?.hasUpdates).toBe(true);
    expect(vm.freshnessResult()?.outdatedCount).toBe(1);
  });
});
