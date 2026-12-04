import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { SAMPLE_KNOWLEDGE_OVERVIEW } from '../knowledge/knowledge.sample-fallback';
import { INVOKE, Transport, WIRE } from '../transport';
import { KnowledgeOperations } from './knowledge.operations';

describe('KnowledgeOperations (Tauri IPC wire)', () => {
  it('resolves sidecar screenshot URLs and syncs bundles directly to disk via Tauri IPC', async () => {
    const invoked: { cmd: string; args: unknown }[] = [];
    const fakeInvoke = async <T>(cmd: string, args?: unknown): Promise<T> => {
      invoked.push({ cmd, args });
      if (cmd === 'knowledge_sidecar_url') return 'http://127.0.0.1:54321' as T;
      if (cmd === 'knowledge_sync_workspace') {
        return { targetDir: '/home/user/Documents/KnowledgeBase/billing-claims', fileCount: 18 } as T;
      }
      return undefined as T;
    };

    TestBed.configureTestingModule({
      providers: [
        { provide: WIRE, useValue: 'ipc' },
        { provide: INVOKE, useValue: fakeInvoke },
        {
          provide: Transport,
          useValue: {
            request: () => of(SAMPLE_KNOWLEDGE_OVERVIEW),
          },
        },
      ],
    });

    const ops = TestBed.inject(KnowledgeOperations);
    const { isLiveHost } = await ops.overview();
    expect(isLiveHost).toBe(true);
    expect(ops.screenshotUrl('acme-billing', 'screenshots/invoice-overview.svg')).toBe(
      'http://127.0.0.1:54321/api/modules/knowledge/systems/acme-billing/screenshots/invoice-overview.svg',
    );

    const synced = await ops.downloadBundle('Billing & Claims', ['acme-billing', 'acme-claims'], []);
    expect(synced.fromLiveHost).toBe(true);
    expect(synced.fileName).toContain('/home/user/Documents/KnowledgeBase/billing-claims');
    expect(invoked.map((call) => call.cmd)).toEqual([
      'knowledge_sidecar_url',
      'knowledge_sync_workspace',
      'knowledge_open_folder',
    ]);
  });
});
