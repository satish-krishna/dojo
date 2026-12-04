import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import type * as z from 'zod/mini';
import { deploymentFolder } from '../contracts/registry';
import { DeploymentOperations } from '../operations/deployment.operations';
import type { AppError } from '../transport';
import { brandCss } from './brand-css';
import {
  brandSchema,
  moduleListSchema,
  validateDeploymentCrossFile,
  type Brand,
  type GroupId,
  type ModuleId,
  type ModuleList,
  type RemoteModuleConfig,
} from './brand.schema';

/** One entry of the side menu: a module the deployment switched on, named and drawn the way its brand says. */
export interface ShellModule {
  id: ModuleId;
  label: string;
  description: string;
  icon: string;
  path: string;
  remote?: RemoteModuleConfig;
}

/** One group of the side menu. */
export interface ShellGroup {
  id: GroupId;
  label: string;
  modules: ShellModule[];
}

/** Where the bundle came from, and what was wrong with it when it could not be used. */
export interface BrandProblem {
  source: string;
  issues: string[];
}

/**
 * Loads the deployment's brand bundle and module list once at start-up, through jig's transport port so the same code
 * reads them over HTTP or IPC, validates both against their schemas, and
 * applies the brand to the page: the color, font and radius tokens, the font stylesheet, the favicon and the title.
 * Nothing about a brand is compiled in, so one build serves every brand; a reader might expect the default brand in
 * `styles.css`, but that file only holds an unbranded fallback. `?deployment=<name>` previews a bundle under
 * `deployments/` without redeploying.
 */
@Injectable({ providedIn: 'root' })
export class BrandService {
  private readonly document = inject(DOCUMENT);
  private readonly deployment = inject(DeploymentOperations);

  private readonly loaded = signal<{ brand: Brand; modules: ModuleList; folder: string } | null>(null);
  private readonly failure = signal<BrandProblem | null>(null);

  readonly brand = computed(() => this.loaded()?.brand ?? null);
  readonly problem = this.failure.asReadonly();

  /** The side menu: the deployment's groups, labelled by the brand, each holding its modules in order. */
  readonly menu = computed<ShellGroup[]>(() => {
    const state = this.loaded();
    if (!state) return [];
    const remotes = state.modules.remotes ?? {};
    return state.modules.groups.map((group) => ({
      id: group.id,
      label: state.brand.groups[group.id].label,
      modules: group.modules.map((id) => {
        const meta = state.brand.modules[id];
        const remote = remotes[id];
        return {
          id,
          ...meta,
          path: id === 'home' ? '/' : `/${id}`,
          ...(remote ? { remote } : {}),
        };
      }),
    }));
  });

  /** Every module the deployment switched on, in menu order. */
  readonly navigation = computed<ShellModule[]>(() => this.menu().flatMap((group) => group.modules));

  /** The brand's mark, resolved against the bundle folder. */
  readonly logoMarkUrl = computed(() => {
    const state = this.loaded();
    return state ? this.assetUrl(state.folder, state.brand.assets.logoMark) : '';
  });

  async load(): Promise<void> {
    const preview = this.previewName();
    const folder = deploymentFolder(preview);
    try {
      const [brand, modules] = await Promise.all([
        this.valid(folder + 'brand.json', this.deployment.brand(preview), brandSchema),
        this.valid(folder + 'modules.json', this.deployment.modules(preview), moduleListSchema),
      ]);
      const crossIssues = validateDeploymentCrossFile(brand, modules);
      if (crossIssues.length > 0) {
        throw new BrandLoadError({ source: folder + 'brand.json', issues: crossIssues });
      }
      this.apply(brand, folder);
      this.loaded.set({ brand, modules, folder });
    } catch (error) {
      this.failure.set(error instanceof BrandLoadError ? error.problem : { source: folder, issues: [String(error)] });
    }
  }

  /** `?deployment=<name>` previews a bundle under `deployments/`; anything else means the active deployment. */
  private previewName(): string | null {
    const view = this.document.defaultView;
    const preview = view ? new URL(view.location.href).searchParams.get('deployment') : null;
    return preview && /^[a-z0-9-]+$/.test(preview) ? preview : null;
  }

  private async valid<T>(source: string, wire: Observable<unknown>, schema: z.ZodMiniType<T>): Promise<T> {
    let body: unknown;
    try {
      body = await firstValueFrom(wire);
    } catch (error) {
      const appError = error as AppError;
      const issue =
        appError.kind === 'notFound' ? 'the file was not found' : appError.message || 'the file could not be read';
      throw new BrandLoadError({ source, issues: [issue] });
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new BrandLoadError({
        source,
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
      });
    }
    return parsed.data;
  }

  private apply(brand: Brand, folder: string): void {
    const head = this.document.head;
    this.upsert('style', 'shell-brand-tokens', head).textContent = brandCss(brand);

    if (brand.typography.stylesheet) {
      const fonts = this.upsert('link', 'shell-brand-fonts', head) as HTMLLinkElement;
      fonts.rel = 'stylesheet';
      fonts.href = this.assetUrl(folder, brand.typography.stylesheet);
    }

    const icon = this.upsert('link', 'shell-brand-favicon', head) as HTMLLinkElement;
    icon.rel = 'icon';
    icon.href = this.assetUrl(folder, brand.assets.favicon);

    this.document.title = brand.product.name;
  }

  private upsert(tag: 'style' | 'link', id: string, parent: HTMLElement): HTMLElement {
    const existing = this.document.getElementById(id);
    if (existing) return existing;
    const element = this.document.createElement(tag);
    element.id = id;
    parent.appendChild(element);
    return element;
  }

  private assetUrl(folder: string, asset: string): string {
    return new URL(folder + asset, this.document.baseURI).href;
  }
}

class BrandLoadError extends Error {
  constructor(readonly problem: BrandProblem) {
    super(`${problem.source}: ${problem.issues.join('; ')}`);
  }
}
