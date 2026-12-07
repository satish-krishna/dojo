import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { DOJO_EVENT_BUS, createDojoLogger } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from '../brand/brand.testing';
import { provideShellIcons } from '../brand/shell-icons';
import { provideShellContract } from '../shell-contract';
import { ActivityPage } from './activity-page';
import { ActivityPageViewModel } from './activity-page.view-model';
import { OtelActivityLoggerService, provideActivityLogging } from './index';

describe('ActivityPage', () => {
  beforeAll(() => {
    if (typeof globalThis.ResizeObserver === 'undefined') {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      };
    }
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ActivityPage],
      providers: [
        provideRouter([]),
        provideShellIcons(),
        provideFakeDeployment({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() }),
        provideShellContract(),
        provideActivityLogging(),
      ],
    }).compileComponents();
    await TestBed.inject(BrandService).load();
    TestBed.inject(OtelActivityLoggerService).start();
  });

  it('renders session log entries published across modules and clears them on demand', async () => {
    const fixture = TestBed.createComponent(ActivityPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    expect(page.textContent).toContain('No activity recorded yet');

    const logger = createDojoLogger(TestBed.inject(DOJO_EVENT_BUS), 'requests');
    const kbLogger = createDojoLogger(TestBed.inject(DOJO_EVENT_BUS), 'knowledge');
    logger.action('Reviewed refund policy');
    logger.failure('Draft submission failed', new Error('Network timeout'));
    kbLogger.action('Opened document overview.md');
    await TestBed.inject(OtelActivityLoggerService).whenReady();
    await fixture.whenStable();

    expect(page.textContent).toContain('Reviewed refund policy');
    expect(page.textContent).toContain('Draft submission failed');
    expect(page.textContent).toContain('Network timeout');
    expect(page.textContent).toContain('Opened document overview.md');
    expect(page.textContent).toContain('3 of 3');

    const vm = fixture.debugElement.injector.get(ActivityPageViewModel);
    expect(vm.availableModules()).toEqual(['knowledge', 'requests']);
    vm.setSourceModule('knowledge');
    await fixture.whenStable();
    expect(page.textContent).toContain('1 of 3');
    expect(page.textContent).toContain('Opened document overview.md');
    expect(page.textContent).not.toContain('Reviewed refund policy');

    const clearButton = [...page.querySelectorAll('button')].find((b) => b.textContent?.includes('Clear session log'));
    clearButton?.click();
    await fixture.whenStable();

    expect(page.textContent).toContain('No activity recorded yet');
  });

  it('promotes duration_ms into the duration column and toggles extra attributes inline', async () => {
    const fixture = TestBed.createComponent(ActivityPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;

    const logger = createDojoLogger(TestBed.inject(DOJO_EVENT_BUS), 'catalog');
    logger.result('Pull completed', { duration_ms: 14 });
    logger.action('Inspected agent', { agent_id: 'reply-drafter', duration_ms: 5 });
    logger.failure('Sync failed', new Error('Upstream 502'), { http_status: 502 });
    await TestBed.inject(OtelActivityLoggerService).whenReady();
    await fixture.whenStable();

    // Duration is promoted to the main row, and duration-only entries do not show an expand toggle.
    expect(page.textContent).toContain('14 ms');
    expect(page.textContent).toContain('5 ms');
    expect(page.querySelector('button[aria-label*="Pull completed"]')).toBeNull();

    // Error entries auto-expand so exception details are immediately readable.
    const errorToggle = page.querySelector<HTMLButtonElement>('button[aria-label*="Sync failed"]');
    expect(errorToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(page.textContent).toContain('Upstream 502');
    expect(page.textContent).toContain('http_status');

    // Non-error entries with extra attributes start collapsed with a +1 badge and expand on click.
    const actionToggle = page.querySelector<HTMLButtonElement>('button[aria-label*="Inspected agent"]');
    expect(actionToggle?.getAttribute('aria-expanded')).toBe('false');
    expect(page.textContent).not.toContain('reply-drafter');

    actionToggle?.click();
    await fixture.whenStable();

    expect(actionToggle?.getAttribute('aria-expanded')).toBe('true');
    expect(page.textContent).toContain('agent_id');
    expect(page.textContent).toContain('reply-drafter');
  });
});
