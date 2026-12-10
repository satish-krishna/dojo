import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { form, validateStandardSchema } from '@angular/forms/signals';
import { NavigationEnd, Router } from '@angular/router';
import { DOJO_BRAND, DOJO_EVENT_BUS, createDojoLogger } from '@satish-krishna/dojo-shell-contract';
import { filter, map, startWith } from 'rxjs';
import type { ClonedRepository } from '../../../contracts';
import { CHANGES_MODULE_ID, changesLocation } from '../changes-location';
import { RepoChangesOperations } from '../repo-changes.operations';
import { EMPTY_CLONE_REPO_FORM, cloneRepoSchema, type CloneRepoFormModel } from './changes-page.models';

/**
 * Component-scoped ViewModel for the Hoshin SDLC Changes module (`/changes` and `/changes/<repoId>`).
 * Lists repositories cloned under `<dataDir>/repos/`, clones new user-supplied Git URLs into `repos/`,
 * and switches seamlessly into `KataChangesScreen` once a cloned repository is open.
 */
@Injectable()
export class ChangesPageViewModel {
  private readonly router = inject(Router);
  private readonly ops = inject(RepoChangesOperations);
  private readonly brand = inject(DOJO_BRAND);
  private readonly bus = inject(DOJO_EVENT_BUS, { optional: true });
  private readonly logger = this.bus ? createDojoLogger(this.bus, CHANGES_MODULE_ID) : null;
  private readonly destroyRef = inject(DestroyRef);

  private readonly location = toSignal(
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      map(() => changesLocation(this.router.url)),
      startWith(changesLocation(this.router.url)),
    ),
    { initialValue: changesLocation(this.router.url) },
  );

  private readonly cloneDraft = signal<CloneRepoFormModel>({ ...EMPTY_CLONE_REPO_FORM });
  private readonly moduleMeta = this.brand.moduleMeta(CHANGES_MODULE_ID);

  readonly activeRepoId = computed(() => this.location().repoId);
  readonly moduleLabel = computed(() => this.moduleMeta()?.label ?? 'Changes');
  readonly moduleDescription = computed(
    () =>
      this.moduleMeta()?.description ??
      'Clone a Git repository into the local repos folder and work its changes from intent to pull request.',
  );

  readonly repos = signal<readonly ClonedRepository[]>([]);
  readonly loading = signal(false);
  readonly cloning = signal(false);
  readonly errorMessage = signal<string | null>(null);
  readonly cloneForm = form(this.cloneDraft, (path) => validateStandardSchema(path, cloneRepoSchema));

  constructor() {
    void this.refreshRepos();
    this.destroyRef.onDestroy(() => {
      this.cloning.set(false);
    });
  }

  async refreshRepos(): Promise<void> {
    this.loading.set(true);
    this.errorMessage.set(null);
    try {
      const list = await this.ops.listRepos();
      this.repos.set(list);
    } catch (error) {
      this.repos.set([]);
      this.errorMessage.set(this.messageOf(error));
    } finally {
      this.loading.set(false);
    }
  }

  async cloneRepository(): Promise<void> {
    if (this.cloning() || this.cloneForm().invalid()) {
      this.errorMessage.set('Enter a valid Git repository URL before cloning.');
      return;
    }

    const draft = this.cloneDraft();
    this.cloning.set(true);
    this.errorMessage.set(null);
    try {
      const payload = {
        url: draft.url.trim(),
        ...(draft.name.trim() ? { name: draft.name.trim() } : {}),
        ...(draft.branch.trim() ? { branch: draft.branch.trim() } : {}),
        ...(draft.tokenEnv.trim() ? { tokenEnv: draft.tokenEnv.trim() } : {}),
      };
      const cloned = await (this.logger
        ? this.logger.track('Clone repository', () => this.ops.cloneRepo(payload))
        : this.ops.cloneRepo(payload));
      this.cloneDraft.set({ ...EMPTY_CLONE_REPO_FORM });
      await this.refreshRepos();
      this.openRepository(cloned.id);
    } catch (error) {
      this.errorMessage.set(this.messageOf(error));
    } finally {
      this.cloning.set(false);
    }
  }

  openRepository(repoId: string): void {
    void this.router.navigate([`/${CHANGES_MODULE_ID}`, repoId]);
  }

  private messageOf(error: unknown): string {
    if (error instanceof Error) return error.message;
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && message.length > 0 ? message : String(error);
  }
}
