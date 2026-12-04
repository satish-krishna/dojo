import { TestBed } from '@angular/core/testing';
import { DOJO_MESSAGE_CATEGORIES, DOJO_STATUS_MESSAGES } from '@satish-krishna/dojo-shell-contract';
import { provideShellContract } from '../../shell-contract';
import { StatusTicker } from './status-ticker';
import { StatusTickerViewModel } from './status-ticker.view-model';

describe('StatusTicker & DOJO_STATUS_MESSAGES', () => {
  it('provides built-in waiting messages and allows modules to register custom categories', () => {
    TestBed.configureTestingModule({
      providers: [provideShellContract()],
    });

    const registry = TestBed.inject(DOJO_STATUS_MESSAGES);
    expect(registry.categories()).toContain(DOJO_MESSAGE_CATEGORIES.waiting);
    expect(registry.messages(DOJO_MESSAGE_CATEGORIES.waiting)().length).toBeGreaterThanOrEqual(5);

    registry.register('claims.triaging', ['Sorting evidence bundles…', '  Sorting evidence bundles…  ', 'Checking SLA clock…']);
    expect(registry.categories()).toContain('claims.triaging');
    expect(registry.messages('claims.triaging')()).toEqual(['Sorting evidence bundles…', 'Checking SLA clock…']);

    // Unknown categories gracefully fall back to the default waiting messages.
    expect(registry.messages('non-existent-category')()).toEqual(registry.messages(DOJO_MESSAGE_CATEGORIES.waiting)());
  });

  it('rotates through custom category messages, supports pause/next controls, and renders explicit progress', async () => {
    await TestBed.configureTestingModule({
      imports: [StatusTicker],
      providers: [provideShellContract()],
    }).compileComponents();

    const registry = TestBed.inject(DOJO_STATUS_MESSAGES);
    registry.replace('demo.progress', ['Step 1: calibrating vectors', 'Step 2: aligning checksums']);

    const fixture = TestBed.createComponent(StatusTicker);
    fixture.componentRef.setInput('category', 'demo.progress');
    fixture.componentRef.setInput('progress', 65);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const vm = fixture.debugElement.injector.get(StatusTickerViewModel);

    expect(el.textContent).toContain('Step 1: calibrating vectors');
    expect(el.textContent).toContain('01 / 02');
    expect(vm.progressPercent(65)).toBe(65);

    const nextBtn = [...el.querySelectorAll('button')].find((b) => b.textContent?.includes('Next quip'));
    expect(nextBtn).toBeTruthy();
    nextBtn?.click();
    fixture.detectChanges();

    expect(el.textContent).toContain('Step 2: aligning checksums');
    expect(el.textContent).toContain('02 / 02');

    const wasPaused = vm.paused();
    const pauseBtn = [...el.querySelectorAll('button')].find(
      (b) => b.textContent?.includes('Pause') || b.textContent?.includes('Resume'),
    );
    pauseBtn?.click();
    fixture.detectChanges();
    expect(vm.paused()).toBe(!wasPaused);
  });
});
