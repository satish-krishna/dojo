import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DOJO_EVENT_BUS } from '@satish-krishna/dojo-shell-contract';
import { App } from './app';
import { BrandService } from './brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from './brand/brand.testing';
import { provideShellIcons } from './brand/shell-icons';
import { provideShellContract } from './shell-contract';

describe('App', () => {
  beforeEach(async () => {
    localStorage.clear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [
        provideRouter([]),
        provideShellIcons(),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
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

  it('reflects unread notifications from DOJO_EVENT_BUS on the topbar trigger', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const trigger = page.querySelector('button[hlmSheetTrigger]');
    expect(trigger?.getAttribute('aria-label')).toBe('Notifications');

    TestBed.inject(DOJO_EVENT_BUS).publish({
      type: 'gate.submission.created',
      sourceModule: 'requests',
      payload: { gateItemId: 'gate-7' },
      notification: { title: 'Draft submitted', detail: 'Waiting for review.', severity: 'waiting' },
    });
    await fixture.whenStable();

    expect(trigger?.getAttribute('aria-label')).toBe('Notifications (1 unread)');
  });
});
