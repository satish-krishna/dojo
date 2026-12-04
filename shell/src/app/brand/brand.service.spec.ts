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
    brand.modules['gate']!.icon = 'icon:not-in-the-set';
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

  it('supports external module slugs and schemaVersion 2 federated remotes purely from data', async () => {
    const brand = sampleBrand();
    brand.modules['billing-triage'] = {
      label: 'Billing triage',
      description: 'External federated module for billing approvals.',
      icon: 'icon:inbox',
    };
    const modules = {
      schemaVersion: 2 as const,
      groups: [
        { id: 'daily' as const, modules: ['home', 'billing-triage'] },
        { id: 'setup' as const, modules: ['gate'] },
      ],
      remotes: {
        'billing-triage': {
          remoteEntry: '/remotes/billing-triage/remoteEntry.json',
          exposedRoutes: './routes',
          apiPrefix: '/api/modules/billing-triage',
        },
      },
    };
    const service = setUp({ 'deployment/brand.json': brand, 'deployment/modules.json': modules });
    await service.load();

    expect(service.problem()).toBeNull();
    const external = service.navigation().find((m) => m.id === 'billing-triage');
    expect(external).toEqual({
      id: 'billing-triage',
      label: 'Billing triage',
      description: 'External federated module for billing approvals.',
      icon: 'icon:inbox',
      path: '/billing-triage',
      remote: {
        remoteEntry: '/remotes/billing-triage/remoteEntry.json',
        exposedRoutes: './routes',
        apiPrefix: '/api/modules/billing-triage',
      },
    });
  });

  it('rejects a deployment when an enabled module in modules.json is missing from brand.json', async () => {
    const modules = {
      schemaVersion: 1 as const,
      groups: [{ id: 'daily' as const, modules: ['home', 'unbranded-ext'] }],
    };
    const service = setUp({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': modules });
    await service.load();

    expect(service.brand()).toBeNull();
    expect(service.problem()).toEqual({
      source: 'deployment/brand.json',
      issues: ['modules.unbranded-ext: enabled in modules.json but missing from brand.json'],
    });
  });

  it('rejects dangling remotes not listed in groups or on schemaVersion 1', async () => {
    const modules = {
      schemaVersion: 2 as const,
      groups: [{ id: 'daily' as const, modules: ['home'] }],
      remotes: {
        ghost: { remoteEntry: '/remotes/ghost/remoteEntry.json' },
      },
    };
    const service = setUp({ 'deployment/brand.json': sampleBrand(), 'deployment/modules.json': modules });
    await service.load();

    expect(service.brand()).toBeNull();
    expect(service.problem()?.source).toBe('deployment/modules.json');
  });

  it('reports a missing bundle through the transport error seam', async () => {
    const service = setUp({ 'deployment/modules.json': sampleModules() });
    await service.load();
    expect(service.problem()).toEqual({ source: 'deployment/brand.json', issues: ['the file was not found'] });
  });
});
