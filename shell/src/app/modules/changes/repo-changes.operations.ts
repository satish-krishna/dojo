import { Injectable, inject } from '@angular/core';
import type {
  HoshinAction,
  HoshinChangeView,
  HoshinCheck,
  HoshinDiff,
  HoshinKnowledge,
  HoshinReadiness,
  HoshinRepoView,
  HoshinRunRequest,
  RunSpec,
} from '@satish-krishna/kata-runner';
import { firstValueFrom } from 'rxjs';
import { Transport } from '../../transport';

/**
 * Operations facade for the hoshin changes of a repository Knowledge Base source, over jig's transport port. Behind the
 * `.NET` Dojo host every call reaches `/api/modules/knowledge/systems/{systemId}/changes/...`, where `Kata.Workflows`'
 * `IKataChanges` runs `kata changes` in the source's work clone. A source is named by its system id, never by a folder.
 */
@Injectable({ providedIn: 'root' })
export class RepoChangesOperations {
  private readonly transport = inject(Transport);

  ready(systemId: string): Promise<HoshinReadiness> {
    return firstValueFrom(this.transport.request('repoChanges.ready', { systemId }));
  }

  repo(systemId: string): Promise<HoshinRepoView> {
    return firstValueFrom(this.transport.request('repoChanges.repo', { systemId }));
  }

  show(systemId: string, system: string, change: string): Promise<HoshinChangeView> {
    return firstValueFrom(this.transport.request('repoChanges.show', { systemId, system, change }));
  }

  context(systemId: string): Promise<readonly HoshinKnowledge[]> {
    return firstValueFrom(this.transport.request('repoChanges.context', { systemId }));
  }

  diff(systemId: string, system: string, change: string): Promise<HoshinDiff> {
    return firstValueFrom(this.transport.request('repoChanges.diff', { systemId, system, change }));
  }

  set(systemId: string, system: string, change: string, action: HoshinAction): Promise<HoshinChangeView> {
    return firstValueFrom(this.transport.request('repoChanges.set', { systemId, system, change, action }));
  }

  check(systemId: string, system: string, change: string): Promise<readonly HoshinCheck[]> {
    return firstValueFrom(this.transport.request('repoChanges.check', { systemId, system, change }));
  }

  runSpec(systemId: string, request: HoshinRunRequest): Promise<RunSpec> {
    return firstValueFrom(this.transport.request('repoChanges.runSpec', { systemId, request }));
  }
}
