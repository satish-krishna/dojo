import { Injectable, InjectionToken, inject } from '@angular/core';
import type { Routes } from '@angular/router';
import {
  DOJO_CONTRACT_VERSION,
  dojoModuleManifestSchema,
  isContractCompatible,
  type DojoModuleManifest,
} from '@satish-krishna/dojo-shell-contract';
import type { RemoteModuleConfig } from '../brand/brand.schema';

export interface LoadedRemoteModule {
  readonly manifest: DojoModuleManifest;
  readonly routes: Routes;
}

export type RemoteLoadOutcome =
  | { readonly kind: 'ready'; readonly module: LoadedRemoteModule }
  | { readonly kind: 'error'; readonly reason: string; readonly issues: readonly string[] };

export interface RemoteModuleTransport {
  load(remoteEntry: string, exposedModule: string): Promise<Record<string, unknown>>;
}

/**
 * Pluggable transport seam for Native Federation (`loadRemoteModule`) or test/harness fakes. Defaults to a dynamic
 * ESM import over `remoteEntry` until Native Federation host wiring supplies `loadRemoteModule`.
 */
export const REMOTE_MODULE_TRANSPORT = new InjectionToken<RemoteModuleTransport>('REMOTE_MODULE_TRANSPORT', {
  providedIn: 'root',
  factory: () => ({
    async load(remoteEntry: string, exposedModule: string): Promise<Record<string, unknown>> {
      const target = exposedModule === './manifest' || exposedModule === './routes' ? remoteEntry : exposedModule;
      return (await import(/* @vite-ignore */ target)) as Record<string, unknown>;
    },
  }),
});

/**
 * Loads and validates an external federated module before the shell mounts its routes: verifies `./manifest` against
 * `dojoModuleManifestSchema`, checks ID parity and `@satish-krishna/dojo-shell-contract` semver compatibility, and isolates any load
 * failure so a broken remote never crashes the console.
 */
@Injectable({ providedIn: 'root' })
export class RemoteModuleLoaderService {
  private readonly transport = inject(REMOTE_MODULE_TRANSPORT);
  private readonly cache = new Map<string, Promise<RemoteLoadOutcome>>();

  load(moduleId: string, remote: RemoteModuleConfig): Promise<RemoteLoadOutcome> {
    const cacheKey = `${moduleId}@${remote.remoteEntry}`;
    const existing = this.cache.get(cacheKey);
    if (existing) return existing;

    const pending = this.resolve(moduleId, remote);
    this.cache.set(cacheKey, pending);
    return pending;
  }

  private async resolve(moduleId: string, remote: RemoteModuleConfig): Promise<RemoteLoadOutcome> {
    const manifestExport = remote.exposedManifest ?? './manifest';
    const routesExport = remote.exposedRoutes ?? './routes';

    let rawManifestModule: Record<string, unknown>;
    try {
      rawManifestModule = await this.transport.load(remote.remoteEntry, manifestExport);
    } catch (error) {
      return {
        kind: 'error',
        reason: 'Could not load remote manifest',
        issues: [error instanceof Error ? error.message : String(error)],
      };
    }

    const parsed = dojoModuleManifestSchema.safeParse(rawManifestModule['DOJO_MODULE_MANIFEST']);
    if (!parsed.success) {
      return {
        kind: 'error',
        reason: 'Remote manifest is invalid',
        issues: parsed.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
      };
    }

    const manifest = parsed.data;
    if (manifest.id !== moduleId) {
      return {
        kind: 'error',
        reason: 'Remote module ID mismatch',
        issues: [`Expected module id "${moduleId}" but remote declared "${manifest.id}".`],
      };
    }

    if (!isContractCompatible(manifest.contractRange, DOJO_CONTRACT_VERSION)) {
      return {
        kind: 'error',
        reason: 'Incompatible shell contract version',
        issues: [
          `Module "${moduleId}" requires @satish-krishna/dojo-shell-contract ${manifest.contractRange}, but shell provides ${DOJO_CONTRACT_VERSION}.`,
        ],
      };
    }

    let rawRoutesModule: Record<string, unknown>;
    try {
      rawRoutesModule = await this.transport.load(remote.remoteEntry, routesExport);
    } catch (error) {
      return {
        kind: 'error',
        reason: 'Could not load remote routes',
        issues: [error instanceof Error ? error.message : String(error)],
      };
    }

    const routes = rawRoutesModule['DOJO_MODULE_ROUTES'];
    if (!Array.isArray(routes)) {
      return {
        kind: 'error',
        reason: 'Remote routes export is invalid',
        issues: [`Expected "${routesExport}" to export DOJO_MODULE_ROUTES as an Angular Routes array.`],
      };
    }

    return { kind: 'ready', module: { manifest, routes: routes as Routes } };
  }
}
