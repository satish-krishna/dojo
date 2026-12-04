import { TestBed } from '@angular/core/testing';
import { MODULE_HARNESS, provideModuleHarness } from '@satish-krishna/dojo-module-harness';
import { DOJO_AUTH, DOJO_BRAND, DOJO_GATED_SAVE, DOJO_NAV } from '@satish-krishna/dojo-shell-contract';

describe('@satish-krishna/dojo-module-harness', () => {
  it('provides all five shell contract ports with dual-brand switching and spy inspection', async () => {
    TestBed.configureTestingModule({
      providers: [provideModuleHarness({ brand: 'engineering' })],
    });

    const harness = TestBed.inject(MODULE_HARNESS);
    const brand = TestBed.inject(DOJO_BRAND);
    const auth = TestBed.inject(DOJO_AUTH);
    const nav = TestBed.inject(DOJO_NAV);
    const gatedSave = TestBed.inject(DOJO_GATED_SAVE);

    expect(auth.isAuthenticated()).toBe(true);
    expect(brand.terms().gate).toBe('Gate');
    expect(brand.theme()).toBe('dark');

    // Switch live to support brand + light theme to verify white-labelling without restarting.
    harness.setBrand('support');
    harness.setTheme('light');
    expect(brand.terms().gate).toBe('Review');
    expect(brand.theme()).toBe('light');

    nav.setBreadcrumbs([{ label: 'Ticket #8' }]);
    expect(harness.breadcrumbs().map((c) => c.label)).toEqual(['Ticket #8']);

    const result = await gatedSave.submit({
      moduleId: 'requests',
      resourceType: 'support.reply',
      resourceId: 'req-8',
      action: 'send',
      title: 'Send reply #8',
      summary: 'Draft reply',
      draftRef: 'draft-8',
      draftHash: 'sha256:888',
      preview: { format: 'markdown', content: 'Hello!' },
      idempotencyKey: 'idem-8',
    });

    expect(result.status).toBe('awaiting_approval');
    expect(harness.submittedProposals()).toHaveLength(1);
    expect(harness.publishedEvents()[0]?.notification?.detail).toContain('Review');
  });
});
