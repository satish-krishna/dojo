import type { KataEvent } from '@satish-krishna/kata-runner';
import { Subject } from 'rxjs';
import type { MinimalEventSource } from '../../shell-contract';
import { runIdFromUrl } from './agent-runs-module';
import type { AgentRunsOperations } from './agent-runs.operations';
import { DojoKataRunnerBackend } from './dojo-kata-runner-backend';

class FakeSource implements MinimalEventSource {
  onmessage: ((event: MessageEvent<string>) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private readonly listeners = new Map<string, () => void>();

  close(): void {
    this.closed = true;
  }

  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, listener);
  }

  send(event: object): void {
    this.onmessage?.({ data: JSON.stringify(event) } as MessageEvent<string>);
  }

  drop(): void {
    this.onerror?.(new Event('error'));
  }

  fire(type: string): void {
    this.listeners.get(type)?.();
  }
}

function setup(origin = '') {
  const urls: string[] = [];
  const source = new FakeSource();
  const operations = { answer: vi.fn(async () => undefined) } as unknown as AgentRunsOperations;
  const backend = new DojoKataRunnerBackend({
    operations,
    eventSource: (url) => {
      urls.push(url);
      return source;
    },
    apiOrigin: () => origin,
    hostChanges: new Subject<unknown>(),
  });
  return { backend, source, urls, operations };
}

describe('DojoKataRunnerBackend', () => {
  it('reads a run from its events stream and completes on the terminal event', () => {
    const { backend, source, urls } = setup('http://127.0.0.1:5005/');
    const seen: string[] = [];
    let complete = false;
    backend
      .events('r 1')
      .subscribe({ next: (e: KataEvent) => seen.push(e.type), complete: () => (complete = true) });

    source.send({ type: 'run.started' });
    source.send({ type: 'ask.requested', id: 'q1', questions: [] });
    source.send({ type: 'run.completed', exit_code: 0 });

    expect(urls).toEqual(['http://127.0.0.1:5005/api/modules/agent-runs/runs/r%201/events']);
    expect(seen).toEqual(['run.started', 'ask.requested', 'run.completed']);
    expect(complete).toBe(true);
    expect(source.closed).toBe(true);
  });

  it('skips the replayed events after the browser reconnects', () => {
    const { backend, source } = setup();
    const seen: string[] = [];
    backend.events('r1').subscribe((e) => seen.push(e.type));

    source.send({ type: 'run.started' });
    source.send({ type: 'assistant.text', text: 'a' });
    source.drop();
    source.send({ type: 'run.started' });
    source.send({ type: 'assistant.text', text: 'a' });
    source.send({ type: 'turn' });

    expect(seen).toEqual(['run.started', 'assistant.text', 'turn']);
  });

  it('ends on the host end event and tells the list to refresh', () => {
    const { backend, source, urls } = setup();
    let changes = 0;
    backend.changes().subscribe(() => changes++);
    let complete = false;
    backend.events('r1').subscribe({ complete: () => (complete = true) });

    source.fire('end');

    expect(urls[0]).toBe('api/modules/agent-runs/runs/r1/events');
    expect(complete).toBe(true);
    expect(changes).toBe(1);
  });

  it('tells the list to refresh when a run starts waiting on a person', () => {
    const { backend, source } = setup();
    let changes = 0;
    backend.changes().subscribe(() => changes++);
    backend.events('r1').subscribe();

    source.send({ type: 'turn' });
    source.send({ type: 'ask.requested', id: 'q1', questions: [] });

    expect(changes).toBe(1);
  });

  it('passes answers through the operations facade', async () => {
    const { backend, operations } = setup();
    await backend.answer('r1', 'q1', [['yes']]);
    expect(operations.answer).toHaveBeenCalledWith('r1', 'q1', [['yes']]);
  });
});

describe('runIdFromUrl', () => {
  it('reads the run id only under the agent-runs module', () => {
    expect(runIdFromUrl('/agent-runs/abc?x=1')).toBe('abc');
    expect(runIdFromUrl('/agent-runs')).toBeNull();
    expect(runIdFromUrl('/runs/abc')).toBeNull();
  });
});
