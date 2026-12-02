import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom } from 'rxjs';
import { HttpTransport, API_BASE_URL } from './http.transport';

describe('HttpTransport', () => {
  let http: HttpTestingController;
  let sut: HttpTransport;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: '' }, HttpTransport],
    });
    http = TestBed.inject(HttpTestingController);
    sut = TestBed.inject(HttpTransport);
  });

  afterEach(() => http.verify());

  it('reads the active deployment brand relative to the base href', async () => {
    const promise = firstValueFrom(sut.request('deployment.brand', { deployment: null }));
    const req = http.expectOne('deployment/brand.json');
    expect(req.request.method).toBe('GET');
    req.flush({ schemaVersion: 1 });
    expect(await promise).toEqual({ schemaVersion: 1 });
  });

  it('reads a preview deployment from its folder', async () => {
    const promise = firstValueFrom(sut.request('deployment.modules', { deployment: 'support-example' }));
    http.expectOne('deployments/support-example/modules.json').flush({ schemaVersion: 1, modules: ['home'] });
    expect(await promise).toEqual({ schemaVersion: 1, modules: ['home'] });
  });
});
