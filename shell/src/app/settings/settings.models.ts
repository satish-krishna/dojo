import * as z from 'zod/mini';

export interface DesktopSettings {
  readonly sidecarUrl: string;
  readonly knowledgeWorkspaceRoot: string;
  readonly knowledgeCatalogDir: string;
}

export type SidecarRuntimeMode = 'local-sidecar' | 'external-host' | 'browser';

export interface DesktopSettingsSnapshot {
  readonly settings: DesktopSettings;
  readonly activeSidecarUrl: string;
  readonly sidecarMode: SidecarRuntimeMode;
  readonly effectiveWorkspaceRoot: string;
  readonly effectiveCatalogDir: string;
  readonly settingsFilePath: string;
  readonly isPortable: boolean;
  readonly isDesktop: boolean;
}

export interface SidecarTestResult {
  readonly reachable: boolean;
  readonly url: string;
  readonly statusCode: number | null;
  readonly detail: string;
}

const optionalHttpUrl = z.string().check(
  z.refine(
    (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return true;
      return /^https?:\/\/[^\s/]+(?::\d+)?(?:\/[^\s]*)?$/i.test(trimmed);
    },
    'Leave blank for the bundled local sidecar, or enter a valid http:// or https:// URL.',
  ),
);

export const desktopSettingsSchema = z.object({
  sidecarUrl: optionalHttpUrl,
  knowledgeWorkspaceRoot: z.string(),
  knowledgeCatalogDir: z.string(),
});

export type DesktopSettingsFormModel = z.infer<typeof desktopSettingsSchema>;

export const EMPTY_DESKTOP_SETTINGS: DesktopSettings = {
  sidecarUrl: '',
  knowledgeWorkspaceRoot: '',
  knowledgeCatalogDir: '',
};
