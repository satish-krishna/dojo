import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { App } from './app';
import { BrandService } from './brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from './brand/brand.testing';
import { provideShellIcons } from './brand/shell-icons';

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideShellIcons(),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
      ],
    }).compileComponents();
    await TestBed.inject(BrandService).load();
  });

  it('renders the brand and the deployment module list once the bundle loads', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.querySelector('nav')?.getAttribute('aria-label')).toBe('Sample modules');
    expect([...page.querySelectorAll('[hlmSidebarMenuButton]')].map((link) => link.lastElementChild?.textContent?.trim())).toEqual([
      'Overview',
      'Requests',
      'Reviews',
    ]);
    expect([...page.querySelectorAll('[hlmSidebarGroupLabel]')].map((label) => label.textContent?.trim())).toEqual([
      'Daily',
      'Setup',
    ]);
    expect(page.textContent).toContain('Sample Desk');
  });

  it('starts in the brand default theme', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
