import { type Observable, of, throwError } from 'rxjs';
import { ROUTES, type OperationName, type Req, type Res } from '../contracts';
import { NormalizingTransport, Transport } from '../transport';
import { COLOR_TOKENS, type Brand, type ModuleList } from './brand.schema';

/** A complete, valid brand for unit tests. A sample, not a brand anyone ships. */
export function sampleBrand(): Brand {
  const theme = (color: string) =>
    Object.fromEntries(COLOR_TOKENS.map((token) => [token, color])) as Brand['themes']['light'];
  const module = (label: string, icon: string) => ({ label, description: `${label} for the sample`, icon });
  return {
    schemaVersion: 1,
    product: { name: 'Sample Desk', shortName: 'Sample', tagline: 'A sample brand for tests.' },
    assets: { logoMark: 'mark.svg', favicon: 'favicon.svg' },
    typography: { sans: 'Sample Sans', mono: 'Sample Mono' },
    shape: { radius: '0.5rem' },
    themes: { light: { ...theme('#ffffff'), primary: '#0f6b66' }, dark: { ...theme('#000000'), primary: '#0f6b66' } },
    defaultTheme: 'light',
    modules: {
      home: module('Overview', 'icon:house'),
      catalog: module('Assistants', 'icon:bot'),
      knowledge: module('Knowledge', 'icon:book-open'),
      workflows: module('Playbooks', 'icon:workflow'),
      runs: module('Jobs', 'icon:play'),
      code: module('Code', 'icon:code-xml'),
      requests: module('Requests', 'icon:inbox'),
      gate: module('Reviews', 'seal:関'),
    },
    groups: { daily: { label: 'Daily' }, setup: { label: 'Setup' } },
    terms: { gate: 'Review', run: 'Job', approver: 'Reviewer', flavor: 'Sample' },
  };
}

export function sampleModules(): ModuleList {
  return {
    schemaVersion: 1,
    groups: [
      { id: 'daily', modules: ['home', 'requests'] },
      { id: 'setup', modules: ['gate'] },
    ],
  };
}

/**
 * A fake wire for tests: answers each deployment operation from the files given, keyed by the path the HTTP route would
 * use, and fails like a missing file otherwise. It sits under the real NormalizingTransport, as a live wire would.
 */
export function provideFakeDeployment(files: Record<string, unknown>) {
  class FakeWire extends Transport {
    request<K extends OperationName>(op: K, payload: Req<K>): Observable<Res<K>> {
      const path = ROUTES[op].path(payload);
      return path in files ? of(files[path] as Res<K>) : throwError(() => ({ status: 404, error: 'missing' }));
    }
  }
  return { provide: Transport, useValue: new NormalizingTransport(new FakeWire()) };
}
