import { TestBed } from '@angular/core/testing';
import { DOJO_CONTRACT_VERSION, isContractCompatible } from '@satish-krishna/dojo-shell-contract';
import {
  REMOTE_MODULE_TRANSPORT,
  RemoteModuleLoaderService,
  type RemoteModuleTransport,
} from './remote-module-loader.service';

function setUp(load: RemoteModuleTransport['load']): RemoteModuleLoaderService {
  TestBed.configureTestingModule({
    providers: [{ provide: REMOTE_MODULE_TRANSPORT, useValue: { load } }],
  });
  return TestBed.inject(RemoteModuleLoaderService);
}

describe('isContractCompatible', () => {
  it('checks caret and exact semver ranges against host version', () => {
    expect(isContractCompatible('^0.1.0', '0.1.0')).toBe(true);
    expect(isContractCompatible('^0.1.0', '0.1.3')).toBe(true);
    expect(isContractCompatible('^0.1.0', '0.2.0')).toBe(false);
    expect(isContractCompatible('^1.0.0', '1.4.2')).toBe(true);
    expect(isContractCompatible('0.1.0', '0.1.0')).toBe(true);
    expect(isContractCompatible('^1.2.0', '1.0.0')).toBe(false);
    expect(isContractCompatible('^2.0.0', '1.9.0')).toBe(false);
    expect(isContractCompatible('0.1.1', '0.1.0')).toBe(false);
  });
});

describe('RemoteModuleLoaderService', () => {
  const remote = {
    remoteEntry: '/remotes/requests/remoteEntry.json',
    exposedManifest: './manifest',
    exposedRoutes: './routes',
  };

  it('loads and caches a valid external module manifest and routes', async () => {
    const loadSpy = vi.fn(async (_entry: string, exposed: string) => {
      if (exposed === './manifest') {
        return {
          DOJO_MODULE_MANIFEST: {
            schemaVersion: 1,
            id: 'requests',
            version: DOJO_CONTRACT_VERSION,
            contractRange: `^${DOJO_CONTRACT_VERSION}`,
            gateResourceTypes: ['support.reply'],
          },
        };
      }
      return { DOJO_MODULE_ROUTES: [{ path: '' }] };
    });

    const loader = setUp(loadSpy);
    const first = await loader.load('requests', remote);
    const second = await loader.load('requests', remote);

    expect(first.kind).toBe('ready');
    expect(second).toBe(first);
    expect(loadSpy).toHaveBeenCalledTimes(2);
  });

  it('isolates an incompatible shell contract version without throwing', async () => {
    const loader = setUp(async () => ({
      DOJO_MODULE_MANIFEST: {
        schemaVersion: 1,
        id: 'requests',
        version: '9.0.0',
        contractRange: '^9.0.0',
      },
    }));

    const outcome = await loader.load('requests', remote);
    expect(outcome.kind).toBe('error');
    if (outcome.kind === 'error') {
      expect(outcome.reason).toContain('Incompatible shell contract');
    }
  });

  it('rejects a remote whose manifest ID does not match deployment config', async () => {
    const loader = setUp(async () => ({
      DOJO_MODULE_MANIFEST: {
        schemaVersion: 1,
        id: 'other-module',
        version: DOJO_CONTRACT_VERSION,
        contractRange: `^${DOJO_CONTRACT_VERSION}`,
      },
    }));

    const outcome = await loader.load('requests', remote);
    expect(outcome.kind).toBe('error');
    if (outcome.kind === 'error') {
      expect(outcome.reason).toContain('ID mismatch');
    }
  });

  it('isolates network or module load failures gracefully', async () => {
    const loader = setUp(async () => {
      throw new Error('Failed to fetch remoteEntry.json');
    });

    const outcome = await loader.load('requests', remote);
    expect(outcome.kind).toBe('error');
    if (outcome.kind === 'error') {
      expect(outcome.issues[0]).toContain('Failed to fetch remoteEntry.json');
    }
  });
});
