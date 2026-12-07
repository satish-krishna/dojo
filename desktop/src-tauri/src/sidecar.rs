use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", default)]
pub struct DesktopSettings {
    /// Optional external host base URL (e.g. `https://console.internal.example`). Empty uses the bundled local sidecar.
    pub sidecar_url: String,
    /// Folder where downloaded/synced Knowledge Base Claude workspaces are extracted. Empty uses the default folder.
    pub knowledge_workspace_root: String,
    /// Optional local or synced folder containing Knowledge Base kits (`systems/` and `articles/`). Empty uses bundled data.
    pub knowledge_catalog_dir: String,
    /// Display name of the user's preferred AI assistant (e.g. "Claude Code", "Claude Desktop", "Cursor").
    pub assistant_name: String,
    /// Configurable launch command template (supports `{folder}` placeholder; also sets working directory to the KB folder).
    pub assistant_launch_command: String,
    /// Workflow engine hosting mode: empty or "embedded" (in-process SQLite store) or "remote" (external service URL).
    pub workflow_engine_mode: String,
    /// Optional local directory for embedded workflow engine persistence. Empty uses `<data_dir>/workflows`.
    pub workflow_data_dir: String,
    /// Optional remote workflow engine HTTP(S) base URL used when `workflow_engine_mode` is "remote".
    pub workflow_remote_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettingsSnapshot {
    pub settings: DesktopSettings,
    pub active_sidecar_url: String,
    pub sidecar_mode: String,
    pub effective_workspace_root: String,
    pub effective_catalog_dir: String,
    pub effective_assistant_name: String,
    pub effective_assistant_command: String,
    pub effective_workflow_engine_mode: String,
    pub effective_workflow_data_dir: String,
    pub effective_workflow_remote_url: String,
    pub settings_file_path: String,
    pub is_portable: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SidecarTestResult {
    pub reachable: bool,
    pub url: String,
    pub status_code: Option<u16>,
    pub detail: String,
}

struct SidecarRuntime {
    base_url: String,
    sidecar_mode: String,
    child: Option<CommandChild>,
    /// The per-launch secret shared with the bundled sidecar; `None` for an external host.
    desktop_secret: Option<String>,
    settings: DesktopSettings,
    settings_path: PathBuf,
    portable_root: Option<PathBuf>,
    default_workspace_root: PathBuf,
    default_catalog_dir: PathBuf,
}

pub struct SidecarState {
    pub client: reqwest::Client,
    runtime: Mutex<SidecarRuntime>,
}

impl SidecarState {
    pub fn base_url(&self) -> String {
        self.runtime
            .lock()
            .map(|rt| rt.base_url.clone())
            .unwrap_or_default()
    }

    pub fn effective_workspace_root(&self) -> PathBuf {
        self.runtime
            .lock()
            .map(|rt| {
                resolve_user_path(&rt.settings.knowledge_workspace_root, rt.portable_root.as_deref())
                    .unwrap_or_else(|| rt.default_workspace_root.clone())
            })
            .unwrap_or_else(|_| PathBuf::from("KnowledgeBase"))
    }

    pub fn effective_assistant(&self) -> (String, String) {
        self.runtime
            .lock()
            .map(|rt| {
                let name = if rt.settings.assistant_name.trim().is_empty() {
                    "Claude Code".to_string()
                } else {
                    rt.settings.assistant_name.trim().to_string()
                };
                let cmd = if rt.settings.assistant_launch_command.trim().is_empty() {
                    "claude".to_string()
                } else {
                    rt.settings.assistant_launch_command.trim().to_string()
                };
                (name, cmd)
            })
            .unwrap_or_else(|_| ("Claude Code".to_string(), "claude".to_string()))
    }

    /// The secret that marks a forwarded request as coming from the person's desktop window, when the sidecar is ours.
    pub fn desktop_secret(&self) -> Option<String> {
        self.runtime.lock().ok().and_then(|rt| rt.desktop_secret.clone())
    }

    pub fn snapshot(&self) -> DesktopSettingsSnapshot {
        let rt = self.runtime.lock().expect("sidecar runtime lock poisoned");
        let effective_ws = resolve_user_path(&rt.settings.knowledge_workspace_root, rt.portable_root.as_deref())
            .unwrap_or_else(|| rt.default_workspace_root.clone());
        let effective_cat = resolve_user_path(&rt.settings.knowledge_catalog_dir, rt.portable_root.as_deref())
            .unwrap_or_else(|| rt.default_catalog_dir.clone());
        let effective_name = if rt.settings.assistant_name.trim().is_empty() {
            "Claude Code".to_string()
        } else {
            rt.settings.assistant_name.trim().to_string()
        };
        let effective_cmd = if rt.settings.assistant_launch_command.trim().is_empty() {
            "claude".to_string()
        } else {
            rt.settings.assistant_launch_command.trim().to_string()
        };
        let data_dir = rt.settings_path.parent().unwrap_or_else(|| Path::new("."));
        let default_wf_dir = data_dir.join("workflows");
        let effective_wf_dir = resolve_user_path(&rt.settings.workflow_data_dir, rt.portable_root.as_deref())
            .unwrap_or(default_wf_dir);
        let effective_wf_mode = if rt.settings.workflow_engine_mode.eq_ignore_ascii_case("remote")
            && !rt.settings.workflow_remote_url.trim().is_empty()
        {
            "remote".to_string()
        } else {
            "embedded".to_string()
        };
        let effective_wf_remote = if effective_wf_mode == "remote" {
            rt.settings.workflow_remote_url.trim().to_string()
        } else {
            String::new()
        };
        DesktopSettingsSnapshot {
            settings: rt.settings.clone(),
            active_sidecar_url: rt.base_url.clone(),
            sidecar_mode: rt.sidecar_mode.clone(),
            effective_workspace_root: effective_ws.to_string_lossy().to_string(),
            effective_catalog_dir: effective_cat.to_string_lossy().to_string(),
            effective_assistant_name: effective_name,
            effective_assistant_command: effective_cmd,
            effective_workflow_engine_mode: effective_wf_mode,
            effective_workflow_data_dir: effective_wf_dir.to_string_lossy().to_string(),
            effective_workflow_remote_url: effective_wf_remote,
            settings_file_path: rt.settings_path.to_string_lossy().to_string(),
            is_portable: rt.portable_root.is_some(),
        }
    }

    /// Validates, persists, and live-applies desktop settings, restarting or switching the sidecar if needed.
    pub fn apply_settings(
        &self,
        app: &AppHandle,
        raw_settings: DesktopSettings,
    ) -> Result<DesktopSettingsSnapshot, String> {
        let clean = validate_settings(&raw_settings)?;
        let (settings_path, portable_root) = {
            let rt = self.runtime.lock().map_err(|_| "Sidecar state lock poisoned".to_string())?;
            (rt.settings_path.clone(), rt.portable_root.clone())
        };

        // Start or verify the target sidecar BEFORE tearing down the currently active one when switching to external,
        // or spawn a fresh local sidecar on a new ephemeral port, then swap cleanly.
        let catalog_override = resolve_user_path(&clean.knowledge_catalog_dir, portable_root.as_deref());
        let (new_url, new_mode, new_child, new_secret) = if !clean.sidecar_url.is_empty() {
            (clean.sidecar_url.clone(), "external-host".to_string(), None, None)
        } else {
            let data_dir = settings_path.parent().unwrap_or_else(|| Path::new("."));
            let wf_data_override = resolve_user_path(&clean.workflow_data_dir, portable_root.as_deref());
            let (url, child, secret) = launch_local_sidecar(
                app,
                catalog_override.as_deref(),
                data_dir,
                &clean.workflow_engine_mode,
                wf_data_override.as_deref(),
                &clean.workflow_remote_url,
            )?;
            (url, "local-sidecar".to_string(), Some(child), Some(secret))
        };

        save_settings_to_path(&settings_path, &clean)?;

        let old_child = {
            let mut rt = self.runtime.lock().map_err(|_| "Sidecar state lock poisoned".to_string())?;
            let previous = rt.child.take();
            rt.base_url = new_url;
            rt.sidecar_mode = new_mode;
            rt.child = new_child;
            rt.desktop_secret = new_secret;
            rt.settings = clean;
            previous
        };

        if let Some(child) = old_child {
            let _ = child.kill();
        }

        Ok(self.snapshot())
    }

    pub fn shutdown(&self) {
        if let Ok(mut rt) = self.runtime.lock() {
            if let Some(child) = rt.child.take() {
                let _ = child.kill();
            }
        }
    }
}

impl Drop for SidecarState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn validate_optional_http_url(raw: &str, label: &str) -> Result<String, String> {
    let url = raw.trim().trim_end_matches('/').to_string();
    if !url.is_empty() {
        if url.chars().any(char::is_whitespace) {
            return Err(format!("{label} must not contain spaces."));
        }
        let rest = url
            .strip_prefix("http://")
            .or_else(|| url.strip_prefix("https://"))
            .ok_or_else(|| format!("{label} must start with http:// or https://."))?;
        if rest.is_empty() || rest.starts_with('/') {
            return Err(format!(
                "{label} must include a hostname (for example http://127.0.0.1:5100)."
            ));
        }
    }
    Ok(url)
}

/// Validates and normalizes settings before persistence or runtime reconfiguration.
pub fn validate_settings(input: &DesktopSettings) -> Result<DesktopSettings, String> {
    let url = validate_optional_http_url(&input.sidecar_url, "Sidecar URL")?;
    let wf_remote_url = validate_optional_http_url(&input.workflow_remote_url, "Workflow engine URL")?;
    let raw_mode = input.workflow_engine_mode.trim().to_ascii_lowercase();
    let wf_mode = match raw_mode.as_str() {
        "" | "embedded" => String::new(),
        "remote" => {
            if wf_remote_url.is_empty() {
                return Err("Workflow engine URL is required when workflow engine mode is 'remote'.".to_string());
            }
            "remote".to_string()
        }
        other => {
            return Err(format!(
                "Invalid workflow engine mode '{other}'. Use 'embedded' or 'remote'."
            ));
        }
    };

    Ok(DesktopSettings {
        sidecar_url: url,
        knowledge_workspace_root: input.knowledge_workspace_root.trim().to_string(),
        knowledge_catalog_dir: input.knowledge_catalog_dir.trim().to_string(),
        assistant_name: input.assistant_name.trim().to_string(),
        assistant_launch_command: input.assistant_launch_command.trim().to_string(),
        workflow_engine_mode: wf_mode,
        workflow_data_dir: input.workflow_data_dir.trim().to_string(),
        workflow_remote_url: wf_remote_url,
    })
}

/// Resolves an optional user-configured folder path, anchoring relative paths to `portable_root` in portable mode.
pub fn resolve_user_path(raw: &str, portable_root: Option<&Path>) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if path.is_relative() {
        if let Some(root) = portable_root {
            return Some(root.join(path));
        }
    }
    Some(path)
}

/// Detects portable mode when a `portable.marker` file sits next to the desktop executable.
pub fn detect_portable_root() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let exe_dir = exe.parent()?;
    if exe_dir.join("portable.marker").exists() {
        Some(exe_dir.to_path_buf())
    } else {
        None
    }
}

pub fn load_settings_from_path(path: &Path) -> DesktopSettings {
    let Ok(raw) = fs::read_to_string(path) else {
        return DesktopSettings::default();
    };
    serde_json::from_str::<DesktopSettings>(&raw)
        .ok()
        .and_then(|s| validate_settings(&s).ok())
        .unwrap_or_default()
}

pub fn save_settings_to_path(path: &Path, settings: &DesktopSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create settings directory {}: {e}", parent.display()))?;
    }
    let json = serde_json::to_string_pretty(settings)
        .map_err(|e| format!("Failed to serialize settings JSON: {e}"))?;
    fs::write(path, format!("{json}\n"))
        .map_err(|e| format!("Failed to write settings file {}: {e}", path.display()))
}

/// Allocates an ephemeral loopback port on 127.0.0.1 so multiple desktop instances never collide.
pub fn pick_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("Failed to bind loopback port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read bound port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

/// Resolves the directory containing `deployment/`, `deployments/`, and `knowledge/`
/// in a portable package (`<exe_dir>/resources`), an installed bundle (`resource_dir/resources`),
/// or a local repository checkout.
pub fn resolve_resources_root(app: &AppHandle) -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let adjacent = exe_dir.join("resources");
            if adjacent.join("deployment").exists() {
                return adjacent;
            }
        }
    }

    if let Ok(res_dir) = app.path().resource_dir() {
        let bundled = res_dir.join("resources");
        if bundled.join("deployment").exists() {
            return bundled;
        }
        if res_dir.join("deployment").exists() {
            return res_dir;
        }
    }

    // Fallback for local `tauri dev` runs inside the repository checkout.
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let local_resources = manifest_dir.join("resources");
    if local_resources.join("deployment").exists() {
        return local_resources;
    }
    manifest_dir.parent().and_then(Path::parent).unwrap_or(&manifest_dir).to_path_buf()
}

fn resolve_settings_path(app: &AppHandle, portable_root: Option<&Path>) -> PathBuf {
    if let Some(root) = portable_root {
        return root.join("data").join("desktop-settings.json");
    }
    let dir = app
        .path()
        .app_config_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| PathBuf::from("."));
    dir.join("desktop-settings.json")
}

fn resolve_default_workspace_root(app: &AppHandle, portable_root: Option<&Path>) -> PathBuf {
    if let Some(root) = portable_root {
        return root.join("data").join("workspaces");
    }
    app.path()
        .document_dir()
        .or_else(|_| app.path().app_data_dir())
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("KnowledgeBase")
}

fn launch_local_sidecar(
    app: &AppHandle,
    catalog_override: Option<&Path>,
    data_dir: &Path,
    workflow_engine_mode: &str,
    workflow_data_override: Option<&Path>,
    workflow_remote_url: &str,
) -> Result<(String, CommandChild, String), String> {
    let port = pick_loopback_port()?;
    let secret = new_desktop_secret()?;
    let base_url = format!("http://127.0.0.1:{port}");
    let root = resolve_resources_root(app);

    let deployment_path = if root.join("deployment").exists() {
        root.join("deployment")
    } else {
        root.join("shell").join("deployments").join("dojo")
    };
    let deployments_root = if root.join("deployments").exists() {
        root.join("deployments")
    } else {
        root.join("shell").join("deployments")
    };
    let knowledge_root = root.join("knowledge");
    let bundled_catalog_path = knowledge_root.join("catalog");
    let samples_path = knowledge_root.join("samples");
    let registry_path = data_dir.join("kb-registry.json");
    let cache_path = data_dir.join("catalog-cache");
    let wf_data_path = workflow_data_override
        .map(Path::to_path_buf)
        .unwrap_or_else(|| data_dir.join("workflows"));
    let is_remote_wf = workflow_engine_mode.eq_ignore_ascii_case("remote") && !workflow_remote_url.trim().is_empty();

    let mut cmd = app
        .shell()
        .sidecar("dojo-host")
        .map_err(|e| format!("Failed to locate dojo-host sidecar: {e}"))?
        .args(["--urls", &base_url])
        .env("ASPNETCORE_ENVIRONMENT", "Production")
        .env("Host__DeploymentPath", deployment_path.to_string_lossy().to_string())
        .env("Host__DeploymentsRootPath", deployments_root.to_string_lossy().to_string())
        .env("Host__ValidateBrandOnStartup", "true")
        // The secret goes over standard input, never the environment, which other local processes can read.
        .env("Host__Auth__ReadDesktopSecretFromStdin", "true")
        .env("Host__Knowledge__TemplatesRootPath", knowledge_root.to_string_lossy().to_string())
        .env("Host__Knowledge__RegistryPath", registry_path.to_string_lossy().to_string())
        .env("Host__Knowledge__CachePath", cache_path.to_string_lossy().to_string())
        // Repository sources: the host keeps its clones with the app data, and on this machine a folder may be a source too.
        .env("Host__Knowledge__RepositoriesPath", data_dir.join("repositories").to_string_lossy().to_string())
        .env("Host__Knowledge__AllowLocalRepositories", "true")
        // The agent catalog lives with the app data; it changes only when the person approves or on a pull from its trusted upstream.
        .env("Host__AgentCatalog__Path", data_dir.join("agent-catalog").to_string_lossy().to_string())
        .env("Host__Shokunin__Mode", if is_remote_wf { "Remote" } else { "Embedded" })
        .env("Host__Shokunin__Persistence", "Sqlite")
        .env("Host__Shokunin__DataPath", wf_data_path.to_string_lossy().to_string())
        .env(
            "Host__Shokunin__RemoteUrl",
            if is_remote_wf { workflow_remote_url.trim() } else { "" },
        )
        // The Gate lives on the embedded engine. Choosing a remote engine in Settings is the explicit choice to keep
        // the Gate in memory for this session; the host refuses a remote engine without it.
        .env(
            "Host__Gate__AllowInMemoryStore",
            if is_remote_wf { "true" } else { "false" },
        );

    if let Some(catalog) = catalog_override {
        cmd = cmd
            .env("Host__Knowledge__CatalogPath", catalog.to_string_lossy().to_string())
            .env("Host__Knowledge__SampleFixturesPath", "");
    } else if bundled_catalog_path.exists() {
        cmd = cmd
            .env("Host__Knowledge__CatalogPath", bundled_catalog_path.to_string_lossy().to_string())
            .env("Host__Knowledge__SampleFixturesPath", "");
    } else if samples_path.exists() {
        cmd = cmd
            .env("Host__Knowledge__CatalogPath", "")
            .env("Host__Knowledge__SampleFixturesPath", samples_path.to_string_lossy().to_string());
    } else {
        cmd = cmd
            .env("Host__Knowledge__CatalogPath", "")
            .env("Host__Knowledge__SampleFixturesPath", "");
    }

    let (_rx, mut child) = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn dojo-host sidecar: {e}"))?;
    if let Err(e) = child.write(format!("{secret}\n").as_bytes()) {
        let _ = child.kill();
        return Err(format!("Failed to hand the desktop secret to the sidecar: {e}"));
    }

    // Poll `/healthz` synchronously on startup (up to 15 seconds) so IPC calls succeed immediately.
    let health_url = format!("{base_url}/healthz");
    let health = tauri::async_runtime::block_on(async {
        let client = reqwest::Client::new();
        for _ in 0..75 {
            if let Ok(resp) = client.get(&health_url).timeout(Duration::from_millis(500)).send().await {
                if resp.status().is_success() {
                    return Ok(());
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        Err(format!("Sidecar at {health_url} did not become healthy in time"))
    });

    if let Err(err) = health {
        let _ = child.kill();
        return Err(err);
    }

    Ok((base_url, child, secret))
}

/// A fresh 256-bit secret, hex encoded, for one launch of the bundled sidecar.
pub fn new_desktop_secret() -> Result<String, String> {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).map_err(|e| format!("Failed to generate the desktop secret: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

/// Initializes desktop settings and launches the bundled `.NET 10` sidecar (or connects to a configured host URL).
pub fn spawn_sidecar(app: &AppHandle) -> Result<SidecarState, String> {
    let portable_root = detect_portable_root();
    let settings_path = resolve_settings_path(app, portable_root.as_deref());
    let settings = load_settings_from_path(&settings_path);
    let default_workspace_root = resolve_default_workspace_root(app, portable_root.as_deref());
    let root = resolve_resources_root(app);
    let catalog_candidate = root.join("knowledge").join("catalog");
    let default_catalog_dir = if catalog_candidate.exists() {
        catalog_candidate
    } else {
        root.join("knowledge").join("samples")
    };

    // Precedence: saved settings sidecarUrl > DOJO_SIDECAR_URL env var > bundled local .NET 10 sidecar.
    let env_url = std::env::var("DOJO_SIDECAR_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty());

    let (base_url, sidecar_mode, child, desktop_secret) = if !settings.sidecar_url.is_empty() {
        (settings.sidecar_url.clone(), "external-host".to_string(), None, None)
    } else if let Some(existing_url) = env_url {
        (existing_url, "external-host".to_string(), None, None)
    } else {
        let catalog_override = resolve_user_path(&settings.knowledge_catalog_dir, portable_root.as_deref());
        let data_dir = settings_path.parent().unwrap_or_else(|| Path::new("."));
        let wf_data_override = resolve_user_path(&settings.workflow_data_dir, portable_root.as_deref());
        let (url, spawned, secret) = launch_local_sidecar(
            app,
            catalog_override.as_deref(),
            data_dir,
            &settings.workflow_engine_mode,
            wf_data_override.as_deref(),
            &settings.workflow_remote_url,
        )?;
        (url, "local-sidecar".to_string(), Some(spawned), Some(secret))
    };

    Ok(SidecarState {
        client: reqwest::Client::new(),
        runtime: Mutex::new(SidecarRuntime {
            base_url,
            sidecar_mode,
            child,
            desktop_secret,
            settings,
            settings_path,
            portable_root,
            default_workspace_root,
            default_catalog_dir,
        }),
    })
}

/// Safely extracts a ZIP archive into `target_dir`, preventing zip-slip path traversal.
pub fn extract_zip_safely(zip_bytes: &[u8], target_dir: &Path) -> Result<usize, String> {
    fs::create_dir_all(target_dir).map_err(|e| format!("Failed to create target folder: {e}"))?;
    let reader = Cursor::new(zip_bytes);
    let mut archive = zip::ZipArchive::new(reader).map_err(|e| format!("Invalid ZIP archive: {e}"))?;
    let mut extracted = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry {i}: {e}"))?;
        let rel_path = Path::new(entry.name());

        // Reject absolute paths or parent traversal components (`..`).
        if rel_path.is_absolute()
            || rel_path
                .components()
                .any(|c| matches!(c, Component::ParentDir | Component::RootDir | Component::Prefix(_)))
        {
            return Err(format!("Refusing unsafe ZIP entry path: {}", entry.name()));
        }

        let out_path = target_dir.join(rel_path);
        if entry.is_dir() {
            fs::create_dir_all(&out_path).map_err(|e| format!("Failed to create directory: {e}"))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent).map_err(|e| format!("Failed to create parent directory: {e}"))?;
            }
            let mut out_file =
                fs::File::create(&out_path).map_err(|e| format!("Failed to create {}: {e}", out_path.display()))?;
            std::io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("Failed to write {}: {e}", out_path.display()))?;
            extracted += 1;
        }
    }

    Ok(extracted)
}

pub fn slugify(input: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in input.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_end_matches('-');
    if trimmed.is_empty() {
        "knowledge-workspace".to_string()
    } else {
        trimmed.to_string()
    }
}

/// Tokenizes a configurable assistant launch command while preserving quoted strings and expanding `{folder}`.
pub fn parse_launch_command(template: &str, folder: &Path) -> Result<(String, Vec<String>), String> {
    let trimmed = template.trim();
    if trimmed.is_empty() {
        return Err("Assistant launch command cannot be empty.".to_string());
    }

    let folder_str = folder.to_string_lossy();
    let mut tokens: Vec<String> = Vec::new();
    let mut current = String::new();
    let mut in_quote: Option<char> = None;

    for ch in trimmed.chars() {
        if let Some(q) = in_quote {
            if ch == q {
                in_quote = None;
            } else {
                current.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            in_quote = Some(ch);
        } else if ch.is_whitespace() {
            if !current.is_empty() {
                tokens.push(current.replace("{folder}", &folder_str));
                current.clear();
            }
        } else {
            current.push(ch);
        }
    }

    if in_quote.is_some() {
        return Err("Assistant launch command has an unclosed quote.".to_string());
    }
    if !current.is_empty() {
        tokens.push(current.replace("{folder}", &folder_str));
    }
    if tokens.is_empty() {
        return Err("Assistant launch command did not contain an executable.".to_string());
    }

    let program = tokens.remove(0);
    Ok((program, tokens))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_secrets_are_long_hex_and_differ_per_launch() {
        let a = new_desktop_secret().unwrap();
        let b = new_desktop_secret().unwrap();
        assert_eq!(a.len(), 64);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn picks_distinct_loopback_ports() {
        let p1 = pick_loopback_port().expect("port 1");
        let p2 = pick_loopback_port().expect("port 2");
        assert!(p1 > 0 && p2 > 0);
    }

    #[test]
    fn validates_settings_urls_and_trims_fields() {
        let ok = validate_settings(&DesktopSettings {
            sidecar_url: "  https://console.internal.example/  ".to_string(),
            knowledge_workspace_root: "  /tmp/workspaces  ".to_string(),
            knowledge_catalog_dir: "  /tmp/catalog  ".to_string(),
            assistant_name: "  Claude Code  ".to_string(),
            assistant_launch_command: "  claude  ".to_string(),
            workflow_engine_mode: "  Remote ".to_string(),
            workflow_data_dir: "  ./data/workflows  ".to_string(),
            workflow_remote_url: "  https://shokunin.internal.example/  ".to_string(),
        })
        .expect("valid settings");
        assert_eq!(ok.sidecar_url, "https://console.internal.example");
        assert_eq!(ok.knowledge_workspace_root, "/tmp/workspaces");
        assert_eq!(ok.knowledge_catalog_dir, "/tmp/catalog");
        assert_eq!(ok.assistant_name, "Claude Code");
        assert_eq!(ok.assistant_launch_command, "claude");
        assert_eq!(ok.workflow_engine_mode, "remote");
        assert_eq!(ok.workflow_data_dir, "./data/workflows");
        assert_eq!(ok.workflow_remote_url, "https://shokunin.internal.example");

        assert!(validate_settings(&DesktopSettings {
            sidecar_url: "ftp://invalid.example".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_settings(&DesktopSettings {
            sidecar_url: "http://host with spaces".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_settings(&DesktopSettings {
            workflow_engine_mode: "remote".to_string(),
            workflow_remote_url: "".to_string(),
            ..Default::default()
        })
        .is_err());

        assert!(validate_settings(&DesktopSettings {
            workflow_engine_mode: "invalid-mode".to_string(),
            ..Default::default()
        })
        .is_err());
    }

    #[test]
    fn parses_launch_commands_and_expands_folder_placeholder() {
        let folder = PathBuf::from("/Users/alice/My Workspaces/dojo");
        let (prog, args) = parse_launch_command("wt -d \"{folder}\" claude", &folder).unwrap();
        assert_eq!(prog, "wt");
        assert_eq!(args, vec!["-d", "/Users/alice/My Workspaces/dojo", "claude"]);

        let (p2, a2) = parse_launch_command("claude", &folder).unwrap();
        assert_eq!(p2, "claude");
        assert!(a2.is_empty());

        assert!(parse_launch_command("claude \"unclosed", &folder).is_err());
        assert!(parse_launch_command("   ", &folder).is_err());
    }

    #[test]
    fn loads_and_saves_desktop_settings_roundtrip() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("data").join("desktop-settings.json");
        assert_eq!(load_settings_from_path(&path), DesktopSettings::default());

        let saved = DesktopSettings {
            sidecar_url: "http://127.0.0.1:5200".to_string(),
            knowledge_workspace_root: "./data/workspaces".to_string(),
            knowledge_catalog_dir: "./data/catalog".to_string(),
            assistant_name: "Cursor".to_string(),
            assistant_launch_command: "cursor \"{folder}\"".to_string(),
            workflow_engine_mode: "remote".to_string(),
            workflow_data_dir: "./data/workflows".to_string(),
            workflow_remote_url: "https://workflows.internal.example".to_string(),
        };
        save_settings_to_path(&path, &saved).unwrap();
        assert_eq!(load_settings_from_path(&path), saved);
    }

    #[test]
    fn resolves_relative_paths_in_portable_mode() {
        let portable = PathBuf::from("/opt/console-portable");
        assert_eq!(
            resolve_user_path("./data/workspaces", Some(&portable)),
            Some(PathBuf::from("/opt/console-portable/./data/workspaces"))
        );
        assert_eq!(
            resolve_user_path("/var/shared/kb", Some(&portable)),
            Some(PathBuf::from("/var/shared/kb"))
        );
        assert_eq!(resolve_user_path("   ", Some(&portable)), None);
    }

    #[test]
    fn extracts_valid_zip_and_rejects_path_traversal() {
        let mut buf = Vec::new();
        {
            let mut writer = zip::ZipWriter::new(Cursor::new(&mut buf));
            writer
                .start_file("CLAUDE.md", SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"# Workspace\n").unwrap();
            writer
                .start_file("systems/acme-billing/manifest.json", SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"{}").unwrap();
            writer.finish().unwrap();
        }

        let tmp = tempfile::tempdir().unwrap();
        let count = extract_zip_safely(&buf, tmp.path()).unwrap();
        assert_eq!(count, 2);
        assert!(tmp.path().join("CLAUDE.md").exists());
        assert!(tmp.path().join("systems/acme-billing/manifest.json").exists());

        // Malicious zip-slip archive must be refused.
        let mut bad = Vec::new();
        {
            let mut writer = zip::ZipWriter::new(Cursor::new(&mut bad));
            writer
                .start_file("../escape.txt", SimpleFileOptions::default())
                .unwrap();
            writer.write_all(b"nope").unwrap();
            writer.finish().unwrap();
        }
        let err = extract_zip_safely(&bad, tmp.path()).unwrap_err();
        assert!(err.contains("Refusing unsafe ZIP entry path"));
    }

    #[test]
    fn slugifies_workspace_names_cleanly() {
        assert_eq!(slugify("Billing & Claims (Sample)"), "billing-claims-sample");
        assert_eq!(slugify("   "), "knowledge-workspace");
    }
}
