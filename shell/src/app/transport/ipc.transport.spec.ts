import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { vi } from 'vitest';
import { IpcTransport, INVOKE, type InvokeFn } from './ipc.transport';

describe('IpcTransport', () => {
  it('invokes the mapped command with the payload and returns its result', async () => {
    const invokeSpy = vi.fn().mockResolvedValue({ schemaVersion: 1 });
    TestBed.configureTestingModule({ providers: [IpcTransport, { provide: INVOKE, useValue: invokeSpy as InvokeFn }] });
    const res = await firstValueFrom(TestBed.inject(IpcTransport).request('deployment.brand', { deployment: null }));
    expect(invokeSpy).toHaveBeenCalledWith('deployment_brand', { deployment: null });
    expect(res).toEqual({ schemaVersion: 1 });
  });
});
