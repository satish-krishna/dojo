import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BrandService } from '../brand/brand.service';
import { provideShellIcons } from '../brand/shell-icons';
import { INVOKE, WIRE } from '../transport';
import { SettingsPage } from './settings-page';
import { SettingsPageViewModel } from './settings-page.view-model';

const BRAND_STUB = {
  navigation: () => [{ id: 'home', label: 'Home', path: '/', icon: 'icon:house', description: '' }],
};

describe('SettingsPage', () => {
  beforeEach(() => {
    globalThis.localStorage?.removeItem('console.desktop.settings.v1');
  });

  it('loads and persists browser preferences when running outside Tauri', async () => {
    await TestBed.configureTestingModule({
      imports: [SettingsPage],
      providers: [provideRouter([]), provideShellIcons(), { provide: BrandService, useValue: BRAND_STUB }],
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const vm = fixture.debugElement.injector.get(SettingsPageViewModel);
    await vm.load();
    fixture.detectChanges();

    expect(vm.snapshot()?.sidecarMode).toBe('browser');
    expect(vm.snapshot()?.isDesktop).toBe(false);

    vm.settingsForm.sidecarUrl().value.set('https://console.internal.example/');
    vm.settingsForm.knowledgeWorkspaceRoot().value.set('/tmp/kb-workspaces');
    vm.settingsForm.knowledgeCatalogDir().value.set('/tmp/kb-catalog');
    vm.settingsForm.workflowEngineMode().value.set('remote');
    vm.settingsForm.workflowDataDir().value.set('/tmp/workflow-data');
    vm.settingsForm.workflowRemoteUrl().value.set('https://workflows.internal.example/');
    vm.applyAssistantPreset(vm.assistantPresets[3]);
    await vm.save();
    fixture.detectChanges();

    expect(vm.snapshot()?.settings.sidecarUrl).toBe('https://console.internal.example');
    expect(vm.snapshot()?.effectiveWorkspaceRoot).toBe('/tmp/kb-workspaces');
    expect(vm.snapshot()?.effectiveCatalogDir).toBe('/tmp/kb-catalog');
    expect(vm.snapshot()?.effectiveAssistantName).toBe('Cursor');
    expect(vm.snapshot()?.effectiveAssistantCommand).toBe('cursor "{folder}"');
    expect(vm.snapshot()?.effectiveWorkflowEngineMode).toBe('remote');
    expect(vm.snapshot()?.effectiveWorkflowDataDir).toBe('/tmp/workflow-data');
    expect(vm.snapshot()?.effectiveWorkflowRemoteUrl).toBe('https://workflows.internal.example');
    expect(vm.statusMessage()).toContain('Preferences saved');

    await vm.resetToDefaults();
    expect(vm.snapshot()?.settings.sidecarUrl).toBe('');
    expect(vm.snapshot()?.effectiveWorkflowEngineMode).toBe('embedded');
  });

  it('delegates load, save, test, and reset to Tauri IPC commands in desktop mode', async () => {
    const calls: { cmd: string; args: unknown }[] = [];
    const invokeMock = async <T>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ cmd, args });
      if (cmd === 'desktop_get_settings') {
        return {
          settings: {
            sidecarUrl: '',
            knowledgeWorkspaceRoot: '',
            knowledgeCatalogDir: '',
            assistantName: '',
            assistantLaunchCommand: '',
            workflowEngineMode: '',
            workflowDataDir: '',
            workflowRemoteUrl: '',
          },
          activeSidecarUrl: 'http://127.0.0.1:41234',
          sidecarMode: 'local-sidecar',
          effectiveWorkspaceRoot: '/portable/data/workspaces',
          effectiveCatalogDir: '/portable/resources/knowledge/catalog',
          effectiveAssistantName: 'Claude Code',
          effectiveAssistantCommand: 'claude',
          effectiveWorkflowEngineMode: 'embedded',
          effectiveWorkflowDataDir: '/portable/data/workflows',
          effectiveWorkflowRemoteUrl: '',
          settingsFilePath: '/portable/data/desktop-settings.json',
          isPortable: true,
        } as T;
      }
      if (cmd === 'desktop_save_settings') {
        return {
          settings: (args as { settings: unknown }).settings,
          activeSidecarUrl: 'http://127.0.0.1:5200',
          sidecarMode: 'external-host',
          effectiveWorkspaceRoot: '/shared/workspaces',
          effectiveCatalogDir: '/shared/catalog',
          effectiveAssistantName: 'Claude Code',
          effectiveAssistantCommand: 'claude',
          effectiveWorkflowEngineMode: 'remote',
          effectiveWorkflowDataDir: '/shared/workflows',
          effectiveWorkflowRemoteUrl: 'http://127.0.0.1:5300',
          settingsFilePath: '/portable/data/desktop-settings.json',
          isPortable: true,
        } as T;
      }
      if (cmd === 'desktop_test_sidecar') {
        return {
          reachable: true,
          url: 'http://127.0.0.1:5200',
          statusCode: 200,
          detail: 'Healthy (200 OK)',
        } as T;
      }
      return undefined as T;
    };

    await TestBed.configureTestingModule({
      imports: [SettingsPage],
      providers: [
        provideRouter([]),
        provideShellIcons(),
        { provide: BrandService, useValue: BRAND_STUB },
        { provide: WIRE, useValue: 'ipc' },
        { provide: INVOKE, useValue: invokeMock },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SettingsPage);
    fixture.detectChanges();
    const vm = fixture.debugElement.injector.get(SettingsPageViewModel);
    await vm.load();

    expect(vm.snapshot()?.isDesktop).toBe(true);
    expect(vm.snapshot()?.isPortable).toBe(true);
    expect(vm.snapshot()?.effectiveWorkflowEngineMode).toBe('embedded');

    vm.settingsForm.sidecarUrl().value.set('http://127.0.0.1:5200');
    vm.settingsForm.knowledgeWorkspaceRoot().value.set('/shared/workspaces');
    vm.settingsForm.knowledgeCatalogDir().value.set('/shared/catalog');
    vm.settingsForm.workflowEngineMode().value.set('remote');
    vm.settingsForm.workflowDataDir().value.set('/shared/workflows');
    vm.settingsForm.workflowRemoteUrl().value.set('http://127.0.0.1:5300');

    await vm.testConnection();
    expect(vm.testResult()?.reachable).toBe(true);

    await vm.save();
    expect(vm.snapshot()?.sidecarMode).toBe('external-host');
    expect(vm.snapshot()?.effectiveWorkflowEngineMode).toBe('remote');
    expect(calls.map((c) => c.cmd)).toContain('desktop_save_settings');
    expect(calls.map((c) => c.cmd)).toContain('desktop_test_sidecar');
  });
});
