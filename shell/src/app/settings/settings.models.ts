import * as z from 'zod/mini';

export interface DesktopSettings {
  readonly sidecarUrl: string;
  readonly knowledgeWorkspaceRoot: string;
  readonly knowledgeCatalogDir: string;
  readonly assistantName: string;
  readonly assistantLaunchCommand: string;
  readonly workflowEngineMode: string;
  readonly workflowDataDir: string;
  readonly workflowRemoteUrl: string;
}

export type SidecarRuntimeMode = 'local-sidecar' | 'external-host' | 'browser';

export interface DesktopSettingsSnapshot {
  readonly settings: DesktopSettings;
  readonly activeSidecarUrl: string;
  readonly sidecarMode: SidecarRuntimeMode;
  readonly effectiveWorkspaceRoot: string;
  readonly effectiveCatalogDir: string;
  readonly effectiveAssistantName: string;
  readonly effectiveAssistantCommand: string;
  readonly effectiveWorkflowEngineMode: string;
  readonly effectiveWorkflowDataDir: string;
  readonly effectiveWorkflowRemoteUrl: string;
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

export interface AssistantPreset {
  readonly id: string;
  readonly name: string;
  readonly command: string;
}

export const ASSISTANT_PRESETS: readonly AssistantPreset[] = [
  { id: 'claude-code', name: 'Claude Code', command: 'claude' },
  { id: 'claude-desktop', name: 'Claude Desktop', command: 'claude-desktop "{folder}"' },
  { id: 'vscode', name: 'VS Code', command: 'code "{folder}"' },
  { id: 'cursor', name: 'Cursor', command: 'cursor "{folder}"' },
  { id: 'codex', name: 'Codex CLI', command: 'codex' },
];

const optionalHttpUrl = z.string().check(
  z.refine(
    (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return true;
      return /^https?:\/\/[^\s/]+(?::\d+)?(?:\/[^\s]*)?$/i.test(trimmed);
    },
    'Leave blank for the default local mode, or enter a valid http:// or https:// URL.',
  ),
);

const workflowEngineModeField = z.string().check(
  z.refine(
    (value: string) => {
      const trimmed = value.trim().toLowerCase();
      return trimmed === '' || trimmed === 'embedded' || trimmed === 'remote';
    },
    'Leave blank for embedded local mode, or enter "embedded" or "remote".',
  ),
);

export const desktopSettingsSchema = z.object({
  sidecarUrl: optionalHttpUrl,
  knowledgeWorkspaceRoot: z.string(),
  knowledgeCatalogDir: z.string(),
  assistantName: z.string(),
  assistantLaunchCommand: z.string(),
  workflowEngineMode: workflowEngineModeField,
  workflowDataDir: z.string(),
  workflowRemoteUrl: optionalHttpUrl,
});

export type DesktopSettingsFormModel = z.infer<typeof desktopSettingsSchema>;

export const EMPTY_DESKTOP_SETTINGS: DesktopSettings = {
  sidecarUrl: '',
  knowledgeWorkspaceRoot: '',
  knowledgeCatalogDir: '',
  assistantName: '',
  assistantLaunchCommand: '',
  workflowEngineMode: '',
  workflowDataDir: '',
  workflowRemoteUrl: '',
};
