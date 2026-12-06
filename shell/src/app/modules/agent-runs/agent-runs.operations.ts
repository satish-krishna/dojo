import { Injectable, inject } from '@angular/core';
import type { CatalogEntry, KataRunInfo, RunSpec } from '@satish-krishna/kata-runner';
import { firstValueFrom } from 'rxjs';
import type { KataRunPreview } from '../../contracts/operations';
import { Transport } from '../../transport';

/**
 * Operations facade for agent runs over jig's transport port. Behind the `.NET` Dojo host every call reaches
 * `/api/modules/agent-runs/...`, where `Kata.Workflows`' streaming runner drives the `kata` binary. A run's live
 * event stream is not a request and response, so it is read by `DojoKataRunnerBackend` over Server-Sent Events.
 */
@Injectable({ providedIn: 'root' })
export class AgentRunsOperations {
  private readonly transport = inject(Transport);

  list(): Promise<readonly KataRunInfo[]> {
    return firstValueFrom(this.transport.request('agentRuns.list', undefined));
  }

  catalog(workdir: string): Promise<readonly CatalogEntry[]> {
    return firstValueFrom(this.transport.request('agentRuns.catalog', { workdir }));
  }

  validate(spec: RunSpec): Promise<readonly string[]> {
    return firstValueFrom(this.transport.request('agentRuns.validate', spec));
  }

  preview(spec: RunSpec): Promise<KataRunPreview> {
    return firstValueFrom(this.transport.request('agentRuns.preview', spec));
  }

  start(spec: RunSpec): Promise<KataRunInfo> {
    return firstValueFrom(this.transport.request('agentRuns.start', spec));
  }

  async answer(
    runId: string,
    askId: string,
    answers: readonly (readonly string[])[],
  ): Promise<void> {
    await firstValueFrom(this.transport.request('agentRuns.answer', { runId, askId, answers }));
  }

  async decide(
    runId: string,
    permissionId: string,
    allow: boolean,
    message: string | null,
  ): Promise<void> {
    await firstValueFrom(
      this.transport.request('agentRuns.decide', { runId, permissionId, allow, message }),
    );
  }

  async say(runId: string, messageId: string, text: string): Promise<void> {
    await firstValueFrom(this.transport.request('agentRuns.say', { runId, messageId, text }));
  }

  async cancel(runId: string): Promise<void> {
    await firstValueFrom(this.transport.request('agentRuns.cancel', { runId }));
  }
}
