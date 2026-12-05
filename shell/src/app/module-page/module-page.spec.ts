import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DOJO_NAV } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from '../brand/brand.testing';
import { provideShellIcons } from '../brand/shell-icons';
import { provideShellContract } from '../shell-contract';
import { BUILT_IN_MODULES } from './built-in-modules';
import { ModulePage } from './module-page';

describe('ModulePage', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ModulePage],
      providers: [
        provideRouter([]),
        provideShellIcons(),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ module: 'requests' })) } },
      ],
    }).compileComponents();
    await TestBed.inject(BrandService).load();
  });

  it('renders sub-breadcrumbs and executes command bar actions projected through DOJO_NAV', async () => {
    const fixture = TestBed.createComponent(ModulePage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.querySelector('section')?.getAttribute('data-dojo-module')).toBe('requests');

    const executed = vi.fn();
    const nav = TestBed.inject(DOJO_NAV);
    nav.setBreadcrumbs([{ label: 'Ticket #42' }]);
    nav.setCommandBar([{ id: 'submit', label: 'Submit draft', primary: true, execute: executed }]);
    await fixture.whenStable();

    expect(page.querySelector('nav[aria-label="Breadcrumb"]')?.textContent).toContain('Ticket #42');
    const button = page.querySelector('[role="toolbar"] button') as HTMLButtonElement | null;
    expect(button?.textContent?.trim()).toBe('Submit draft');
    button?.click();
    expect(executed).toHaveBeenCalledTimes(1);
    expect(page.textContent).toContain('Coming soon');
    expect(page.textContent).toContain('Requests is coming soon');
  });

  it('loads each built-in module through its dynamic import', async () => {
    const envInjector = TestBed.inject(EnvironmentInjector);
    for (const [id, entry] of Object.entries(BUILT_IN_MODULES)) {
      const mount = await entry.load(envInjector);
      expect(typeof mount.component, `${id} did not load a component`).toBe('function');
    }
  }, 20_000);
});
