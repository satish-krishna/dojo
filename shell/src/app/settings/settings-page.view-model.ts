import { Injectable, computed, inject, signal } from '@angular/core';
import { form, validateStandardSchema } from '@angular/forms/signals';
import { DOJO_EVENT_BUS, createDojoLogger } from '@satish-krishna/dojo-shell-contract';
import { BrandService } from '../brand/brand.service';
import { DesktopSettingsOperations } from '../operations/desktop-settings.operations';
import {
  ASSISTANT_PRESETS,
  EMPTY_DESKTOP_SETTINGS,
  desktopSettingsSchema,
  type AssistantPreset,
  type DesktopSettingsFormModel,
  type DesktopSettingsSnapshot,
  type SidecarTestResult,
} from './settings.models';

/**
 * Component-scoped ViewModel for the `/settings` route. Loads, validates, tests, saves, and resets
 * sidecar URL, Knowledge Base folder locations, and AI assistant launcher command across desktop and web modes.
 */
@Injectable()
export class SettingsPageViewModel {
  private readonly brand = inject(BrandService);
  private readonly ops = inject(DesktopSettingsOperations);
  private readonly bus = inject(DOJO_EVENT_BUS, { optional: true });
  private readonly logger = this.bus ? createDojoLogger(this.bus, 'settings') : null;

  private readonly draft = signal<DesktopSettingsFormModel>({ ...EMPTY_DESKTOP_SETTINGS });

  readonly home = computed(() => this.brand.navigation().find((module) => module.id === 'home') ?? null);
  readonly assistantPresets = ASSISTANT_PRESETS;
  readonly snapshot = signal<DesktopSettingsSnapshot | null>(null);
  readonly settingsForm = form(this.draft, (path) => validateStandardSchema(path, desktopSettingsSchema));
  readonly busy = signal(false);
  readonly statusMessage = signal<string | null>(null);
  readonly errorMessage = signal<string | null>(null);
  readonly testResult = signal<SidecarTestResult | null>(null);

  readonly modeLabel = computed(() => {
    const snap = this.snapshot();
    if (!snap) return 'Loading';
    if (snap.sidecarMode === 'local-sidecar') return 'Bundled local sidecar';
    if (snap.sidecarMode === 'external-host') return 'External host';
    return 'Web browser';
  });

  readonly canTestConnection = computed(() => {
    if (this.busy() || this.settingsForm.sidecarUrl().invalid()) return false;
    const snap = this.snapshot();
    if (snap?.isDesktop) return true;
    return this.draft().sidecarUrl.trim().length > 0;
  });

  constructor() {
    void this.load();
  }

  async load(): Promise<void> {
    this.busy.set(true);
    this.errorMessage.set(null);
    try {
      const snap = await this.ops.load();
      this.snapshot.set(snap);
      this.draft.set({ ...snap.settings });
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  async save(): Promise<void> {
    if (this.settingsForm().invalid()) {
      this.errorMessage.set('Fix validation errors before saving settings.');
      return;
    }
    this.busy.set(true);
    this.statusMessage.set(null);
    this.errorMessage.set(null);
    try {
      const updated = await (this.logger
        ? this.logger.track('Save runtime settings', () => this.ops.save(this.draft()))
        : this.ops.save(this.draft()));
      this.snapshot.set(updated);
      this.draft.set({ ...updated.settings });
      this.statusMessage.set(
        updated.isDesktop
          ? `Settings saved and applied (${updated.sidecarMode === 'local-sidecar' ? 'local sidecar restarted' : updated.activeSidecarUrl}).`
          : 'Preferences saved to browser storage.',
      );
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  async testConnection(): Promise<void> {
    if (!this.canTestConnection()) return;
    this.busy.set(true);
    this.errorMessage.set(null);
    this.testResult.set(null);
    try {
      const targetUrl = this.draft().sidecarUrl;
      const result = await (this.logger
        ? this.logger.track('Test host connection', () => this.ops.testConnection(targetUrl))
        : this.ops.testConnection(targetUrl));
      this.testResult.set(result);
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  async resetToDefaults(): Promise<void> {
    this.busy.set(true);
    this.statusMessage.set(null);
    this.errorMessage.set(null);
    this.testResult.set(null);
    try {
      const updated = await (this.logger
        ? this.logger.track('Reset runtime settings to defaults', () => this.ops.reset())
        : this.ops.reset());
      this.snapshot.set(updated);
      this.draft.set({ ...updated.settings });
      this.statusMessage.set(
        updated.isDesktop
          ? 'Settings reset to defaults and bundled local sidecar restarted.'
          : 'Preferences reset to defaults.',
      );
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    } finally {
      this.busy.set(false);
    }
  }

  applyAssistantPreset(preset: AssistantPreset): void {
    this.draft.update((cur) => ({
      ...cur,
      assistantName: preset.name,
      assistantLaunchCommand: preset.command,
    }));
    this.logger?.action(`Selected assistant preset "${preset.name}"`, { 'settings.assistant': preset.name });
  }

  async openDataFolder(): Promise<void> {
    const dir = this.snapshot()?.effectiveDataDir;
    if (!dir) return;
    this.errorMessage.set(null);
    try {
      await (this.logger
        ? this.logger.track('Open data folder', () => this.ops.openFolder(dir))
        : this.ops.openFolder(dir));
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }

  async openWorkspaceFolder(): Promise<void> {
    const dir = this.snapshot()?.effectiveWorkspaceRoot;
    if (!dir) return;
    this.errorMessage.set(null);
    try {
      await (this.logger
        ? this.logger.track('Open workspace folder', () => this.ops.openFolder(dir))
        : this.ops.openFolder(dir));
    } catch (error) {
      this.errorMessage.set(error instanceof Error ? error.message : String(error));
    }
  }
}
