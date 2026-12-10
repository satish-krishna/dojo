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
import type { CloneRepositoryRequest, ClonedRepository } from '../../contracts';
import { Transport } from '../../transport';

/**
 * Operations facade for Hoshin SDLC repositories and changes over jig's transport port. Behind the `.NET` host every
 * call reaches `/api/modules/changes/repos/...`, where repositories live under `<dataDir>/repos/<repoId>/` and
 * `Kata.Workflows`' `IKataChanges` runs `kata changes` inside the cloned folder.
 */
@Injectable({ providedIn: 'root' })
export class RepoChangesOperations {
  private readonly transport = inject(Transport);

  listRepos(): Promise<readonly ClonedRepository[]> {
    return firstValueFrom(this.transport.request('repoChanges.listRepos', undefined));
  }

  cloneRepo(request: CloneRepositoryRequest): Promise<ClonedRepository> {
    return firstValueFrom(this.transport.request('repoChanges.cloneRepo', request));
  }

  ready(repoId: string): Promise<HoshinReadiness> {
    return firstValueFrom(this.transport.request('repoChanges.ready', { repoId }));
  }

  repo(repoId: string): Promise<HoshinRepoView> {
    return firstValueFrom(this.transport.request('repoChanges.repo', { repoId }));
  }

  show(repoId: string, system: string, change: string): Promise<HoshinChangeView> {
    return firstValueFrom(this.transport.request('repoChanges.show', { repoId, system, change }));
  }

  context(repoId: string): Promise<readonly HoshinKnowledge[]> {
    return firstValueFrom(this.transport.request('repoChanges.context', { repoId }));
  }

  diff(repoId: string, system: string, change: string): Promise<HoshinDiff> {
    return firstValueFrom(this.transport.request('repoChanges.diff', { repoId, system, change }));
  }

  set(repoId: string, system: string, change: string, action: HoshinAction): Promise<HoshinChangeView> {
    return firstValueFrom(this.transport.request('repoChanges.set', { repoId, system, change, action }));
  }

  delete(repoId: string, system: string, change: string): Promise<HoshinRepoView> {
    return firstValueFrom(this.transport.request('repoChanges.delete', { repoId, system, change }));
  }

  check(repoId: string, system: string, change: string): Promise<readonly HoshinCheck[]> {
    return firstValueFrom(this.transport.request('repoChanges.check', { repoId, system, change }));
  }

  runSpec(repoId: string, request: HoshinRunRequest): Promise<RunSpec> {
    return firstValueFrom(this.transport.request('repoChanges.runSpec', { repoId, request }));
  }
}
