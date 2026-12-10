import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEPLOYMENTS_ROOT_PATH } from '../fixtures/host-process.ts';

export interface BrandModuleConfig {
  readonly label: string;
  readonly description: string;
  readonly path?: string;
}

export interface BrandBundle {
  readonly product: {
    readonly name: string;
    readonly shortName: string;
    readonly tagline: string;
  };
  readonly terms: {
    readonly flavor: string;
    readonly gate: string;
    readonly approver?: string;
  };
  readonly modules: Readonly<Record<string, BrandModuleConfig>>;
}

export interface ModulesManifest {
  readonly groups: ReadonlyArray<{
    readonly id: string;
    readonly modules: readonly string[];
  }>;
}

/**
 * Loads a Dojo deployment's `brand.json` and `modules.json` directly from `shell/deployments/<name>/`
 * so Page Objects resolve every visible label and term dynamically — never hardcoding brand copy.
 */
export class DojoBrand {
  readonly name: string;
  readonly bundle: BrandBundle;
  readonly manifest: ModulesManifest;

  private constructor(name: string, bundle: BrandBundle, manifest: ModulesManifest) {
    this.name = name;
    this.bundle = bundle;
    this.manifest = manifest;
  }

  static load(deployment = 'dojo'): DojoBrand {
    const dir = join(DEPLOYMENTS_ROOT_PATH, deployment);
    const bundle = JSON.parse(readFileSync(join(dir, 'brand.json'), 'utf8')) as BrandBundle;
    const manifest = JSON.parse(readFileSync(join(dir, 'modules.json'), 'utf8')) as ModulesManifest;
    return new DojoBrand(deployment, bundle, manifest);
  }

  get productName(): string {
    return this.bundle.product.name;
  }

  get shortName(): string {
    return this.bundle.product.shortName;
  }

  get tagline(): string {
    return this.bundle.product.tagline;
  }

  get flavor(): string {
    return this.bundle.terms.flavor;
  }

  get gateTerm(): string {
    return this.bundle.terms.gate;
  }

  get enabledModuleIds(): readonly string[] {
    return this.manifest.groups.flatMap((g) => g.modules);
  }

  moduleLabel(moduleId: string): string {
    const entry = this.bundle.modules[moduleId];
    if (!entry) {
      throw new Error(`Module "${moduleId}" is not defined in deployments/${this.name}/brand.json`);
    }
    return entry.label;
  }

  modulePath(moduleId: string): string {
    if (moduleId === 'home') return '/';
    return this.bundle.modules[moduleId]?.path ?? `/${moduleId}`;
  }

  urlFor(path: string): string {
    const normalized = path.startsWith('/') ? path : `/${path}`;
    if (this.name === 'dojo') return normalized;
    const sep = normalized.includes('?') ? '&' : '?';
    return `${normalized}${sep}deployment=${encodeURIComponent(this.name)}`;
  }
}
