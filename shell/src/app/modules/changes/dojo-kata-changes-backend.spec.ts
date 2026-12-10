import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { DOJO_BRAND } from '@satish-krishna/dojo-shell-contract';
import { describe, expect, it, vi } from 'vitest';
import { provideShellIcons } from '../../brand/shell-icons';
import type { ClonedRepository } from '../../contracts';
import { changesLocation } from './changes-location';
import { ChangesPage } from './changes-page/changes-page';
import { ChangesPageViewModel } from './changes-page/changes-page.view-model';
import { DojoKataChangesBackend, NO_SOURCE_MESSAGE } from './dojo-kata-changes-backend';
import { RepoChangesOperations } from './repo-changes.operations';

function operations(): RepoChangesOperations {
  return {
    listRepos: vi.fn(async () => []),
    cloneRepo: vi.fn(async (req: { url: string }) => ({
      id: 'greeter',
      name: 'greeter',
      remoteUrl: req.url,
      branch: 'main',
      head: 'abc1234',
      path: '/data/repos/greeter',
      clonedAt: '2026-12-10T00:00:00Z',
    })),
    ready: vi.fn(async () => ({ kind: 'ready' })),
    repo: vi.fn(async (repoId: string) => ({ root: `/data/repos/${repoId}`, branch: 'main', systems: [] })),
    show: vi.fn(async () => ({})),
    set: vi.fn(async () => ({})),
    delete: vi.fn(async (repoId: string) => ({ root: `/data/repos/${repoId}`, branch: 'main', systems: [] })),
    check: vi.fn(async () => []),
    context: vi.fn(async () => []),
    diff: vi.fn(async () => ({})),
    runSpec: vi.fn(async () => ({})),
    jiraSettings: vi.fn(async () => ({ enabled: false, email: null })),
    jiraSaveSettings: vi.fn(async (s: { enabled: boolean; email: string | null }) => s),
    jiraSaveToken: vi.fn(async (host: string) => ({ host, saved: true })),
    jiraStatus: vi.fn(async () => ({ enabled: true, systems: [], unconfigured: [], problems: [] })),
    jiraTicket: vi.fn(async () => ({ key: 'SHOP-7', summary: 'Fix checkout', description: '', issueType: 'Story', status: 'To Do', url: 'https://acme.atlassian.net/browse/SHOP-7', fields: [] })),
    jiraTransitions: vi.fn(async () => [{ id: '21', name: 'Start', to: 'In Progress' }]),
    jiraMove: vi.fn(async () => ({ key: 'SHOP-7', summary: 'Fix checkout', description: '', issueType: 'Story', status: 'In Progress', url: 'https://acme.atlassian.net/browse/SHOP-7', fields: [] })),
    jiraSaveSite: vi.fn(async () => ({ enabled: true, systems: [], unconfigured: [], problems: [] })),
    jiraWhoami: vi.fn(async () => 'Alex Rivera'),
  } as unknown as RepoChangesOperations;
}

describe('DojoKataChangesBackend', () => {
  it('names the cloned repository by its repo id and ignores the root the screens pass back', async () => {
    const ops = operations();
    const backend = new DojoKataChangesBackend(ops);
    await backend.repo('greeter');
    await backend.show('/somewhere/else', 'demo', 'greet-by-name');
    await backend.set('/somewhere/else', 'demo', 'greet-by-name', 'acceptPlan');
    await backend.delete('/somewhere/else', 'demo', 'greet-by-name');
    await backend.runSpec('/somewhere/else', { kind: 'context', system: 'demo' });
    await backend.context('/somewhere/else');
    await backend.diff('/somewhere/else', 'demo', 'greet-by-name');
    expect(ops.context).toHaveBeenCalledWith('greeter');
    expect(ops.diff).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name');
    expect(ops.show).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name');
    expect(ops.set).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name', 'acceptPlan');
    expect(ops.delete).toHaveBeenCalledWith('greeter', 'demo', 'greet-by-name');
    expect(ops.runSpec).toHaveBeenCalledWith('greeter', { kind: 'context', system: 'demo' });
  });

  it('delegates Kata 4.9.0 Jira settings, token login, sites, tickets, transitions, moves, and whoami', async () => {
    const ops = operations();
    const backend = new DojoKataChangesBackend(ops);
    await backend.repo('greeter');

    expect(await backend.jira.settings?.()).toEqual({ enabled: false, email: null });
    expect(await backend.jira.saveSettings?.({ enabled: true, email: 'alex@example.com' })).toEqual({
      enabled: true,
      email: 'alex@example.com',
    });
    await backend.jira.saveToken?.('https://acme.atlassian.net', 'tok-123');
    await backend.jira.status('/ignored');
    await backend.jira.saveSite?.('/ignored', 'demo', 'https://acme.atlassian.net', 'SHOP');
    await backend.jira.ticket('/ignored', 'demo', 'SHOP-7');
    await backend.jira.transitions('/ignored', 'demo', 'SHOP-7');
    await backend.jira.move('/ignored', 'demo', 'SHOP-7', '21');
    expect(await backend.jira.whoami?.('/ignored', 'demo')).toBe('Alex Rivera');

    expect(ops.jiraSaveToken).toHaveBeenCalledWith('https://acme.atlassian.net', 'tok-123');
    expect(ops.jiraStatus).toHaveBeenCalledWith('greeter');
    expect(ops.jiraSaveSite).toHaveBeenCalledWith('greeter', 'demo', 'https://acme.atlassian.net', 'SHOP');
    expect(ops.jiraTicket).toHaveBeenCalledWith('greeter', 'demo', 'SHOP-7');
    expect(ops.jiraTransitions).toHaveBeenCalledWith('greeter', 'demo', 'SHOP-7');
    expect(ops.jiraMove).toHaveBeenCalledWith('greeter', 'demo', 'SHOP-7', '21');
    expect(ops.jiraWhoami).toHaveBeenCalledWith('greeter', 'demo');
  });

  it('asks for a repository when none is open, and turns a transport error into an Error', async () => {
    const ops = operations();
    (ops.repo as ReturnType<typeof vi.fn>).mockRejectedValueOnce({ message: 'Sign in to start or steer a run.' });
    const backend = new DojoKataChangesBackend(ops);
    await expect(backend.ready(null)).rejects.toThrow(NO_SOURCE_MESSAGE);
    await expect(backend.show('/r', 'demo', 'x')).rejects.toThrow(NO_SOURCE_MESSAGE);
    await expect(backend.jira.status('/r')).rejects.toThrow(NO_SOURCE_MESSAGE);
    await expect(backend.repo('greeter')).rejects.toThrow('Sign in to start or steer a run.');
  });
});

describe('changesLocation', () => {
  it('reads the repository id from the path and the change from the query', () => {
    expect(changesLocation('/changes/greeter?change=demo/greet-by-name')).toEqual({
      repoId: 'greeter',
      change: { system: 'demo', change: 'greet-by-name' },
    });
    expect(changesLocation('/changes')).toEqual({ repoId: null, change: null });
    expect(changesLocation('/changes/greeter?change=broken')).toEqual({ repoId: 'greeter', change: null });
    expect(changesLocation('/runs/r1')).toEqual({ repoId: null, change: null });
  });
});

describe('ChangesPage', () => {
  it('lists cloned repositories, validates and clones a repo URL, then opens it', async () => {
    const existing: ClonedRepository = {
      id: 'existing-app',
      name: 'existing-app',
      remoteUrl: 'https://github.com/acme/existing-app.git',
      branch: 'main',
      head: '111aaaa',
      path: '/data/repos/existing-app',
      clonedAt: '2026-12-10T00:00:00Z',
    };
    const ops = operations();
    vi.mocked(ops.listRepos).mockResolvedValue([existing]);

    await TestBed.configureTestingModule({
      imports: [ChangesPage],
      providers: [
        provideRouter([
          { path: 'changes', component: ChangesPage },
          { path: 'changes/:id', component: ChangesPage },
        ]),
        provideShellIcons(),
        { provide: RepoChangesOperations, useValue: ops },
        {
          provide: DOJO_BRAND,
          useValue: {
            moduleMeta: () => () => ({
              label: 'Changes',
              description: 'Clone and work Hoshin repositories.',
              icon: 'seal:改',
            }),
          },
        },
      ],
    }).compileComponents();

    const router = TestBed.inject(Router);
    const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const fixture = TestBed.createComponent(ChangesPage);
    fixture.detectChanges();
    const vm = fixture.debugElement.injector.get(ChangesPageViewModel);
    await vm.refreshRepos();
    fixture.detectChanges();

    expect(vm.activeRepoId()).toBeNull();
    expect(vm.repos()).toEqual([existing]);

    vm.cloneForm.url().value.set('https://github.com/acme/greeter.git');
    vm.cloneForm.branch().value.set('main');
    await vm.cloneRepository();

    expect(ops.cloneRepo).toHaveBeenCalledWith({
      url: 'https://github.com/acme/greeter.git',
      branch: 'main',
    });
    expect(navSpy).toHaveBeenCalledWith(['/changes', 'greeter']);
  });
});
