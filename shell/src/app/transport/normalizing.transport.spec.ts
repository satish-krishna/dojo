import { type Observable, of, throwError, firstValueFrom } from 'rxjs';
import { NormalizingTransport } from './normalizing.transport';
import { Transport } from './transport.port';
import type { OperationName, Req, Res } from '../contracts';
import type { AppError } from './app-error';

/** A fake wire whose single behavior is supplied per test. */
class FakeTransport extends Transport {
  constructor(private readonly impl: () => Observable<unknown>) {
    super();
  }

  request<K extends OperationName>(_op: K, _payload: Req<K>): Observable<Res<K>> {
    return this.impl() as Observable<Res<K>>;
  }
}

describe('NormalizingTransport', () => {
  it('passes a successful response through unchanged', async () => {
    const sut = new NormalizingTransport(new FakeTransport(() => of({ schemaVersion: 1 })));
    expect(await firstValueFrom(sut.request('deployment.brand', { deployment: null }))).toEqual({ schemaVersion: 1 });
  });

  it('folds an HTTP failure into an AppError', async () => {
    const sut = new NormalizingTransport(new FakeTransport(() => throwError(() => ({ status: 404, error: 'gone' }))));
    const err = (await firstValueFrom(sut.request('deployment.brand', { deployment: null })).catch((e) => e)) as AppError;
    expect(err.kind).toBe('notFound');
    expect(err.operation).toBe('deployment.brand');
  });

  it('folds a raw invoke rejection into an AppError', async () => {
    const sut = new NormalizingTransport(new FakeTransport(() => throwError(() => 'no such command')));
    const err = (await firstValueFrom(sut.request('deployment.modules', { deployment: null })).catch((e) => e)) as AppError;
    expect(err.kind).toBe('unexpected');
    expect(err.message).toBe('no such command');
  });
});
