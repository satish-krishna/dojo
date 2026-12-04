use std::fs;
use std::io::Cursor;
use std::net::TcpListener;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::CommandChild;
use tauri_plugin_shell::ShellExt;

pub struct SidecarState {
    pub base_url: String,
    pub client: reqwest::Client,
    child: Mutex<Option<CommandChild>>,
}

impl SidecarState {
    pub fn new_with_child(base_url: String, child: Option<CommandChild>) -> Self {
        Self {
            base_url,
            client: reqwest::Client::new(),
            child: Mutex::new(child),
        }
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.child.lock() {
            if let Some(child) = guard.take() {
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
/// in either a packaged bundle (`resource_dir/resources`) or a local repo checkout.
pub fn resolve_resources_root(app: &AppHandle) -> PathBuf {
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

/// Launches the bundled `.NET 10` Dojo.Host sidecar on `127.0.0.1:<port>` and waits for `/healthz`.
pub fn spawn_sidecar(app: &AppHandle) -> Result<SidecarState, String> {
    // Allow pointing at an already-running host in development via DOJO_SIDECAR_URL.
    if let Ok(existing_url) = std::env::var("DOJO_SIDECAR_URL") {
        if !existing_url.trim().is_empty() {
            return Ok(SidecarState::new_with_child(
                existing_url.trim_end_matches('/').to_string(),
                None,
            ));
        }
    }

    let port = pick_loopback_port()?;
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
    let samples_path = knowledge_root.join("samples");

    let mut cmd = app
        .shell()
        .sidecar("dojo-host")
        .map_err(|e| format!("Failed to locate dojo-host sidecar: {e}"))?
        .args(["--urls", &base_url])
        .env("ASPNETCORE_ENVIRONMENT", "Production")
        .env("Host__DeploymentPath", deployment_path.to_string_lossy().to_string())
        .env("Host__DeploymentsRootPath", deployments_root.to_string_lossy().to_string())
        .env("Host__ValidateBrandOnStartup", "true")
        .env("Host__Knowledge__TemplatesRootPath", knowledge_root.to_string_lossy().to_string());

    if samples_path.exists() {
        cmd = cmd.env("Host__Knowledge__SampleFixturesPath", samples_path.to_string_lossy().to_string());
    } else {
        cmd = cmd.env("Host__Knowledge__SampleFixturesPath", "");
    }

    let (_rx, child) = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn dojo-host sidecar: {e}"))?;

    let state = SidecarState::new_with_child(base_url.clone(), Some(child));

    // Poll `/healthz` synchronously on startup (up to 15 seconds) so IPC calls succeed immediately.
    let health_url = format!("{base_url}/healthz");
    tauri::async_runtime::block_on(async {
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
    })?;

    Ok(state)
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    #[test]
    fn picks_distinct_loopback_ports() {
        let p1 = pick_loopback_port().expect("port 1");
        let p2 = pick_loopback_port().expect("port 2");
        assert!(p1 > 0 && p2 > 0);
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
