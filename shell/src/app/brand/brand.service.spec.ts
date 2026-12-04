import { TestBed } from '@angular/core/testing';
import { BrandService } from './brand.service';
import { provideFakeDeployment, sampleBrand, sampleModules } from './brand.testing';

function setUp(files: Record<string, unknown>): BrandService {
  TestBed.configureTestingModule({ providers: [provideFakeDeployment(files)] });
  return TestBed.inject(BrandService);
}

describe('BrandService', () => {
  beforeEach(() => document.getElementById('shell-brand-tokens')?.remove());

  it('applies a valid bundle: tokens, title and navigation', async () => {
    const service = setUp({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': sampleModules() });
    await service.load();

    expect(service.problem()).toBeNull();
    expect(document.title).toBe('Sample Desk');
    expect(document.getElementById('shell-brand-tokens')?.textContent).toContain('--primary: #0f6b66;');
    expect(service.navigation().map((module) => [module.label, module.path])).toEqual([
      ['Overview', '/'],
      ['Requests', '/requests'],
      ['Reviews', '/gate'],
    ]);
  });

  it('reports every problem in an invalid bundle and applies nothing', async () => {
    const brand = sampleBrand();
    brand.themes.dark.primary = 'teal';
    brand.modules.gate.icon = 'icon:not-in-the-set';
    const service = setUp({ 'deployment/brand.json': brand, 'deployment/modules.json': sampleModules() });
    await service.load();

    expect(service.brand()).toBeNull();
    expect(service.problem()?.source).toBe('deployment/brand.json');
    expect(service.problem()?.issues).toEqual([
      expect.stringContaining('themes.dark.primary'),
      expect.stringContaining('modules.gate.icon'),
    ]);
    expect(document.getElementById('shell-brand-tokens')).toBeNull();
  });

  it('reports a missing bundle through the transport error seam', async () => {
    const service = setUp({ 'deployment/modules.json': sampleModules() });
    await service.load();
    expect(service.problem()).toEqual({ source: 'deployment/brand.json', issues: ['the file was not found'] });
  });
});
