import { Injectable, inject } from '@angular/core';
import { INVOKE, WIRE } from '../transport';
import {
  EMPTY_DESKTOP_SETTINGS,
  type DesktopSettings,
  type DesktopSettingsSnapshot,
  type SidecarTestResult,
} from '../settings/settings.models';

interface RawDesktopSettingsSnapshot {
  readonly settings: DesktopSettings;
  readonly activeSidecarUrl: string;
  readonly sidecarMode: 'local-sidecar' | 'external-host';
  readonly effectiveWorkspaceRoot: string;
  readonly effectiveCatalogDir: string;
  readonly effectiveAssistantName: string;
  readonly effectiveAssistantCommand: string;
  readonly settingsFilePath: string;
  readonly isPortable: boolean;
}

const BROWSER_STORAGE_KEY = 'console.desktop.settings.v1';

/**
 * Operations facade for reading, persisting, resetting, and probing desktop runtime settings
 * (sidecar URL and Knowledge Base folder paths). Uses Tauri IPC commands when running inside the
 * desktop wrapper, and persists cleanly to browser localStorage when running on the web.
 */
@Injectable({ providedIn: 'root' })
export class DesktopSettingsOperations {
  private readonly wire = inject(WIRE, { optional: true }) ?? 'http';
  private readonly invokeFn = inject(INVOKE, { optional: true });

  isDesktop(): boolean {
    return this.wire === 'ipc' && Boolean(this.invokeFn);
  }

  async load(): Promise<DesktopSettingsSnapshot> {
    if (this.wire === 'ipc' && this.invokeFn) {
      const raw = await this.invokeFn<RawDesktopSettingsSnapshot>('desktop_get_settings');
      return { ...raw, isDesktop: true };
    }
    return this.buildBrowserSnapshot(this.readBrowserSettings());
  }

  async save(settings: DesktopSettings): Promise<DesktopSettingsSnapshot> {
    const cleaned = this.normalize(settings);
    if (this.wire === 'ipc' && this.invokeFn) {
      const raw = await this.invokeFn<RawDesktopSettingsSnapshot>('desktop_save_settings', { settings: cleaned });
      return { ...raw, isDesktop: true };
    }
    this.writeBrowserSettings(cleaned);
    return this.buildBrowserSnapshot(cleaned);
  }

  async reset(): Promise<DesktopSettingsSnapshot> {
    if (this.wire === 'ipc' && this.invokeFn) {
      const raw = await this.invokeFn<RawDesktopSettingsSnapshot>('desktop_reset_settings');
      return { ...raw, isDesktop: true };
    }
    this.clearBrowserSettings();
    return this.buildBrowserSnapshot(EMPTY_DESKTOP_SETTINGS);
  }

  async testConnection(url: string): Promise<SidecarTestResult> {
    const trimmed = url.trim().replace(/\/+$/, '');
    if (this.wire === 'ipc' && this.invokeFn) {
      return await this.invokeFn<SidecarTestResult>('desktop_test_sidecar', {
        url: trimmed || null,
      });
    }

    if (!trimmed) {
      return {
        reachable: false,
        url: '',
        statusCode: null,
        detail: 'Enter a host URL to test from the browser, or launch the desktop app to test the bundled sidecar.',
      };
    }

    const healthUrl = `${trimmed}/healthz`;
    try {
      const response = await fetch(healthUrl, { method: 'GET' });
      return {
        reachable: response.ok,
        url: trimmed,
        statusCode: response.status,
        detail: response.ok
          ? `Healthy (${response.status}) at ${healthUrl}`
          : `Endpoint responded with ${response.status} at ${healthUrl}`,
      };
    } catch (error) {
      return {
        reachable: false,
        url: trimmed,
        statusCode: null,
        detail: `Could not reach ${healthUrl}: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  }

  async openFolder(targetDir: string): Promise<void> {
    if (this.wire === 'ipc' && this.invokeFn && targetDir.trim()) {
      await this.invokeFn<void>('knowledge_open_folder', { targetDir: targetDir.trim() });
    }
  }

  private normalize(settings: DesktopSettings): DesktopSettings {
    return {
      sidecarUrl: settings.sidecarUrl.trim().replace(/\/+$/, ''),
      knowledgeWorkspaceRoot: settings.knowledgeWorkspaceRoot.trim(),
      knowledgeCatalogDir: settings.knowledgeCatalogDir.trim(),
      assistantName: (settings.assistantName ?? '').trim(),
      assistantLaunchCommand: (settings.assistantLaunchCommand ?? '').trim(),
    };
  }

  private readBrowserSettings(): DesktopSettings {
    try {
      const raw = globalThis.localStorage?.getItem(BROWSER_STORAGE_KEY);
      if (!raw) return EMPTY_DESKTOP_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<DesktopSettings>;
      return this.normalize({
        sidecarUrl: typeof parsed.sidecarUrl === 'string' ? parsed.sidecarUrl : '',
        knowledgeWorkspaceRoot: typeof parsed.knowledgeWorkspaceRoot === 'string' ? parsed.knowledgeWorkspaceRoot : '',
        knowledgeCatalogDir: typeof parsed.knowledgeCatalogDir === 'string' ? parsed.knowledgeCatalogDir : '',
        assistantName: typeof parsed.assistantName === 'string' ? parsed.assistantName : '',
        assistantLaunchCommand: typeof parsed.assistantLaunchCommand === 'string' ? parsed.assistantLaunchCommand : '',
      });
    } catch {
      return EMPTY_DESKTOP_SETTINGS;
    }
  }

  private writeBrowserSettings(settings: DesktopSettings): void {
    try {
      globalThis.localStorage?.setItem(BROWSER_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota / private mode failures.
    }
  }

  private clearBrowserSettings(): void {
    try {
      globalThis.localStorage?.removeItem(BROWSER_STORAGE_KEY);
    } catch {
      // Ignore storage failures.
    }
  }

  private buildBrowserSnapshot(settings: DesktopSettings): DesktopSettingsSnapshot {
    const origin =
      typeof globalThis.location?.origin === 'string' && globalThis.location.origin !== 'null'
        ? globalThis.location.origin
        : 'Same origin';
    return {
      settings,
      activeSidecarUrl: settings.sidecarUrl || origin,
      sidecarMode: 'browser',
      effectiveWorkspaceRoot: settings.knowledgeWorkspaceRoot || 'Browser downloads folder',
      effectiveCatalogDir: settings.knowledgeCatalogDir || 'Managed by connected host',
      effectiveAssistantName: settings.assistantName || 'Claude Code',
      effectiveAssistantCommand: settings.assistantLaunchCommand || 'claude',
      settingsFilePath: 'Browser local storage',
      isPortable: false,
      isDesktop: false,
    };
  }
}
