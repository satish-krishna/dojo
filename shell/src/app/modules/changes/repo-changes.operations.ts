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
import type {
  CloneRepositoryRequest,
  ClonedRepository,
  JiraSettings,
  JiraStatus,
  JiraTicket,
  JiraTransition,
} from '../../contracts';
import { Transport } from '../../transport';

/**
 * Operations facade for Hoshin SDLC repositories and changes over jig's transport port. Behind the `.NET` host every
 * call reaches `/api/modules/changes/...`, where repositories live under `<dataDir>/repos/<repoId>/` and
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

  jiraSettings(): Promise<JiraSettings> {
    return firstValueFrom(this.transport.request('repoChanges.jiraSettings', undefined));
  }

  jiraSaveSettings(settings: JiraSettings): Promise<JiraSettings> {
    return firstValueFrom(this.transport.request('repoChanges.jiraSaveSettings', settings));
  }

  jiraSaveToken(host: string, token: string): Promise<{ readonly host: string; readonly saved: boolean }> {
    return firstValueFrom(this.transport.request('repoChanges.jiraSaveToken', { host, token }));
  }

  jiraStatus(repoId: string): Promise<JiraStatus> {
    return firstValueFrom(this.transport.request('repoChanges.jiraStatus', { repoId }));
  }

  jiraTicket(repoId: string, system: string, key: string): Promise<JiraTicket> {
    return firstValueFrom(this.transport.request('repoChanges.jiraTicket', { repoId, system, key }));
  }

  jiraTransitions(repoId: string, system: string, key: string): Promise<readonly JiraTransition[]> {
    return firstValueFrom(this.transport.request('repoChanges.jiraTransitions', { repoId, system, key }));
  }

  jiraMove(repoId: string, system: string, key: string, transition: string): Promise<JiraTicket> {
    return firstValueFrom(this.transport.request('repoChanges.jiraMove', { repoId, system, key, transition }));
  }

  jiraSaveSite(repoId: string, system: string, host: string, project: string | null): Promise<JiraStatus> {
    return firstValueFrom(this.transport.request('repoChanges.jiraSaveSite', { repoId, system, host, project }));
  }

  jiraWhoami(repoId: string, system: string): Promise<string> {
    return firstValueFrom(this.transport.request('repoChanges.jiraWhoami', { repoId, system }));
  }
}
