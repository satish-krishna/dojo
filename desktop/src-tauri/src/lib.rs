mod sidecar;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, RunEvent, State};
use urlencoding::encode;

use crate::sidecar::{
    extract_zip_safely, parse_launch_command, slugify, spawn_sidecar, validate_settings, DesktopSettings,
    DesktopSettingsSnapshot, SidecarState, SidecarTestResult,
};

/// Header that marks a request as coming from the person's desktop window (see `Dojo.Host.Identity`).
const DESKTOP_SECRET_HEADER: &str = "X-Dojo-Desktop-Secret";

/// Adds the desktop secret to a request bound for our own sidecar. An external host never receives it.
fn as_person(state: &SidecarState, request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    match state.desktop_secret() {
        Some(secret) => request.header(DESKTOP_SECRET_HEADER, secret),
        None => request,
    }
}

async fn forward_get(state: &SidecarState, path: &str) -> Result<Value, String> {
    let url = format!("{}{}", state.base_url(), path);
    let resp = as_person(state, state.client.get(&url))
        .send()
        .await
        .map_err(|e| format!("Sidecar GET {path} failed: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read sidecar response for {path}: {e}"))?;
    if !status.is_success() {
        return Err(format!("Sidecar GET {path} returned {status}: {text}"));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("Invalid JSON from sidecar GET {path}: {e}"))
}

async fn forward_post(state: &SidecarState, path: &str, body: Value) -> Result<Value, String> {
    let url = format!("{}{}", state.base_url(), path);
    let resp = as_person(state, state.client.post(&url).json(&body))
        .send()
        .await
        .map_err(|e| format!("Sidecar POST {path} failed: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read sidecar response for {path}: {e}"))?;
    if !status.is_success() {
        return Err(format!("Sidecar POST {path} returned {status}: {text}"));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("Invalid JSON from sidecar POST {path}: {e}"))
}

async fn forward_put(state: &SidecarState, path: &str, body: Value) -> Result<Value, String> {
    let url = format!("{}{}", state.base_url(), path);
    let resp = as_person(state, state.client.put(&url).json(&body))
        .send()
        .await
        .map_err(|e| format!("Sidecar PUT {path} failed: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read sidecar response for {path}: {e}"))?;
    if !status.is_success() {
        return Err(format!("Sidecar PUT {path} returned {status}: {text}"));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("Invalid JSON from sidecar PUT {path}: {e}"))
}

async fn forward_delete(state: &SidecarState, path: &str) -> Result<Value, String> {
    let url = format!("{}{}", state.base_url(), path);
    let resp = as_person(state, state.client.delete(&url))
        .send()
        .await
        .map_err(|e| format!("Sidecar DELETE {path} failed: {e}"))?;
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read sidecar response for {path}: {e}"))?;
    if !status.is_success() {
        return Err(format!("Sidecar DELETE {path} returned {status}: {text}"));
    }
    if text.trim().is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_str(&text).map_err(|e| format!("Invalid JSON from sidecar DELETE {path}: {e}"))
}

fn body_as_json(request: Request<'_>) -> Result<Value, String> {
    match request.body() {
        InvokeBody::Json(val) => Ok(val.clone()),
        InvokeBody::Raw(bytes) => {
            serde_json::from_slice(bytes).map_err(|e| format!("Invalid raw IPC JSON body: {e}"))
        }
    }
}

fn deployment_prefix(deployment: Option<String>) -> Result<String, String> {
    match deployment {
        Some(name) if !name.trim().is_empty() => {
            let trimmed = name.trim();
            if trimmed.contains("..") || trimmed.contains('/') || trimmed.contains('\\') {
                return Err(format!("Invalid deployment folder name: {trimmed}"));
            }
            Ok(format!("/deployments/{}", encode(trimmed)))
        }
        _ => Ok("/deployment".to_string()),
    }
}

// --- jig COMMANDS parity (shell/src/app/contracts/registry.ts) ---

#[tauri::command]
async fn deployment_brand(deployment: Option<String>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let prefix = deployment_prefix(deployment)?;
    forward_get(&state, &format!("{prefix}/brand.json")).await
}

#[tauri::command]
async fn deployment_modules(deployment: Option<String>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let prefix = deployment_prefix(deployment)?;
    forward_get(&state, &format!("{prefix}/modules.json")).await
}

#[tauri::command]
async fn auth_me(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/auth/me").await
}

#[tauri::command]
async fn gate_submit(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, "/api/gate/submissions", body).await
}

#[tauri::command]
async fn gate_list(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/gate/submissions").await
}

#[tauri::command(rename_all = "camelCase")]
async fn gate_get(gate_item_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("/api/gate/submissions/{}", encode(&gate_item_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn gate_decide(
    gate_item_id: String,
    decision: String,
    comment: Option<String>,
    revision: Option<i64>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    forward_post(
        &state,
        &format!("/api/gate/submissions/{}/decide", encode(&gate_item_id)),
        json!({ "decision": decision, "comment": comment, "revision": revision }),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn gate_retry_effect(gate_item_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_post(
        &state,
        &format!("/api/gate/submissions/{}/retry-effect", encode(&gate_item_id)),
        json!({}),
    )
    .await
}

#[tauri::command]
async fn catalog_list(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/catalog/entries").await
}

#[tauri::command(rename_all = "camelCase")]
async fn catalog_get(entry_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("/api/catalog/entries/{}", encode(&entry_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn catalog_history(parent_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("/api/gate/submissions?parentId={}", encode(&parent_id))).await
}

#[tauri::command]
async fn catalog_propose(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    let entry_id = body
        .get("entryId")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "entryId is required".to_string())?;
    let path = format!("/api/catalog/entries/{}/proposals", encode(entry_id.trim()));
    forward_post(&state, &path, body).await
}

#[tauri::command]
async fn catalog_upstream(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/catalog/upstream").await
}

#[tauri::command]
async fn catalog_save_upstream(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_put(&state, "/api/catalog/upstream", body).await
}

#[tauri::command]
async fn catalog_check_upstream(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_post(&state, "/api/catalog/upstream/check", json!({})).await
}

#[tauri::command]
async fn catalog_pull_upstream(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_post(&state, "/api/catalog/upstream/pull", json!({})).await
}

/// Paths the window may reach through `sidecar_fetch`: the embedded workflow engine and its gated drafts.
fn is_engine_path(path: &str) -> bool {
    (path.starts_with("/api/modules/workflows/") || path.starts_with("/api/workflows/")) && !path.contains("..")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SidecarFetchResponse {
    status: u16,
    content_type: Option<String>,
    body: String,
}

/// Forwards one workflow-engine request from the window to the sidecar as the person, so the window never holds the
/// desktop secret. Used by the Workflows, Statecharts, Entities and Runs modules in place of a direct `fetch`.
#[tauri::command(rename_all = "camelCase")]
async fn sidecar_fetch(
    method: String,
    path: String,
    body: Option<String>,
    content_type: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<SidecarFetchResponse, String> {
    if !is_engine_path(&path) {
        return Err(format!("Refusing to forward {path}: only workflow engine paths are allowed."));
    }
    let method = reqwest::Method::from_bytes(method.to_ascii_uppercase().as_bytes())
        .map_err(|e| format!("Invalid HTTP method: {e}"))?;
    let url = format!("{}{}", state.base_url(), path);
    let mut request = state.client.request(method, &url);
    if let Some(text) = body {
        request = request
            .header("Content-Type", content_type.unwrap_or_else(|| "application/json".to_string()))
            .body(text);
    }
    let resp = as_person(&state, request)
        .send()
        .await
        .map_err(|e| format!("Sidecar request {path} failed: {e}"))?;
    let status = resp.status().as_u16();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read sidecar response for {path}: {e}"))?;
    Ok(SidecarFetchResponse { status, content_type, body })
}

#[tauri::command]
async fn knowledge_overview(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/modules/knowledge/overview").await
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_system(
    system_id: String,
    version: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let mut path = format!("/api/modules/knowledge/systems/{}", encode(&system_id));
    if let Some(v) = version.filter(|s| !s.trim().is_empty()) {
        path.push_str(&format!("?version={}", encode(v.trim())));
    }
    forward_get(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_diff(
    system_id: String,
    from: Option<String>,
    to: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let mut qs = Vec::new();
    if let Some(f) = from.filter(|s| !s.trim().is_empty()) {
        qs.push(format!("from={}", encode(f.trim())));
    }
    if let Some(t) = to.filter(|s| !s.trim().is_empty()) {
        qs.push(format!("to={}", encode(t.trim())));
    }
    let suffix = if qs.is_empty() {
        String::new()
    } else {
        format!("?{}", qs.join("&"))
    };
    forward_get(
        &state,
        &format!("/api/modules/knowledge/systems/{}/diff{suffix}", encode(&system_id)),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_search(
    query: String,
    systems: Option<Vec<String>>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let mut path = format!("/api/modules/knowledge/search?q={}", encode(&query));
    if let Some(list) = systems.filter(|v| !v.is_empty()) {
        path.push_str(&format!("&systems={}", encode(&list.join(","))));
    }
    forward_get(&state, &path).await
}

#[tauri::command]
async fn knowledge_freshness(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, "/api/modules/knowledge/freshness", body).await
}

#[tauri::command]
async fn knowledge_draft(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, "/api/modules/knowledge/drafts", body).await
}

#[tauri::command]
async fn knowledge_register_source(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, "/api/modules/knowledge/sources", body).await
}

#[tauri::command]
async fn knowledge_update_distribution(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    let system_id = body
        .get("systemId")
        .and_then(Value::as_str)
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "systemId is required".to_string())?;
    let path = format!("/api/modules/knowledge/systems/{}/distribution", encode(system_id.trim()));
    forward_put(&state, &path, body).await
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_check_upstream(
    system_id: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = match system_id.filter(|s| !s.trim().is_empty()) {
        Some(id) => format!("/api/modules/knowledge/check-upstream?systemId={}", encode(id.trim())),
        None => "/api/modules/knowledge/check-upstream".to_string(),
    };
    forward_post(&state, &path, json!({})).await
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_pull_upstream(
    system_id: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("/api/modules/knowledge/systems/{}/pull-upstream", encode(&system_id));
    forward_post(&state, &path, json!({})).await
}

// --- Agent runs (Kata's run screen): each call goes to the host's agent-runs API. A run's live events are read by
// the shell over Server-Sent Events from the sidecar directly, so no command relays them. ---

const AGENT_RUNS: &str = "/api/modules/agent-runs";

#[tauri::command]
async fn agent_runs_list(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("{AGENT_RUNS}/runs")).await
}

#[tauri::command]
async fn agent_runs_catalog(workdir: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("{AGENT_RUNS}/catalog?workdir={}", encode(&workdir))).await
}

#[tauri::command]
async fn agent_runs_validate(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, &format!("{AGENT_RUNS}/validate"), body).await
}

#[tauri::command]
async fn agent_runs_preview(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, &format!("{AGENT_RUNS}/preview"), body).await
}

#[tauri::command]
async fn agent_runs_start(request: Request<'_>, state: State<'_, SidecarState>) -> Result<Value, String> {
    let body = body_as_json(request)?;
    forward_post(&state, &format!("{AGENT_RUNS}/runs"), body).await
}

#[tauri::command(rename_all = "camelCase")]
async fn agent_runs_answer(
    run_id: String,
    ask_id: String,
    answers: Vec<Vec<String>>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{AGENT_RUNS}/runs/{}/answer", encode(&run_id));
    forward_post(&state, &path, json!({ "askId": ask_id, "answers": answers })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn agent_runs_decide(
    run_id: String,
    permission_id: String,
    allow: bool,
    message: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{AGENT_RUNS}/runs/{}/decide", encode(&run_id));
    forward_post(
        &state,
        &path,
        json!({ "permissionId": permission_id, "allow": allow, "message": message }),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn agent_runs_say(
    run_id: String,
    message_id: String,
    text: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{AGENT_RUNS}/runs/{}/say", encode(&run_id));
    forward_post(&state, &path, json!({ "messageId": message_id, "text": text })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn agent_runs_cancel(run_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    let path = format!("{AGENT_RUNS}/runs/{}/cancel", encode(&run_id));
    forward_post(&state, &path, json!({})).await
}

// --- Hoshin SDLC changes & cloned repositories: repositories live under <dataDir>/repos/<repoId>/,
// picked by slug id so the window never names arbitrary host paths. ---

fn repo_changes_path(repo_id: &str) -> String {
    format!("/api/modules/changes/repos/{}", encode(repo_id))
}

#[tauri::command]
async fn repo_changes_list_repos(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/modules/changes/repos").await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_clone_repo(
    url: String,
    name: Option<String>,
    branch: Option<String>,
    token_env: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    forward_post(
        &state,
        "/api/modules/changes/repos/clone",
        json!({ "url": url, "name": name, "branch": branch, "tokenEnv": token_env }),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_ready(repo_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("{}/ready", repo_changes_path(&repo_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_repo(repo_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("{}/repo", repo_changes_path(&repo_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_show(
    repo_id: String,
    system: String,
    change: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/{}/{}", repo_changes_path(&repo_id), encode(&system), encode(&change));
    forward_get(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_context(repo_id: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, &format!("{}/context", repo_changes_path(&repo_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_diff(
    repo_id: String,
    system: String,
    change: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/{}/{}/diff", repo_changes_path(&repo_id), encode(&system), encode(&change));
    forward_get(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_set(
    repo_id: String,
    system: String,
    change: String,
    action: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/{}/{}/set", repo_changes_path(&repo_id), encode(&system), encode(&change));
    forward_post(&state, &path, json!({ "action": action })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_delete(
    repo_id: String,
    system: String,
    change: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/{}/{}", repo_changes_path(&repo_id), encode(&system), encode(&change));
    forward_delete(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_check(
    repo_id: String,
    system: String,
    change: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/{}/{}/check", repo_changes_path(&repo_id), encode(&system), encode(&change));
    forward_post(&state, &path, json!({})).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_run_spec(
    repo_id: String,
    request: Value,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!("{}/runspec", repo_changes_path(&repo_id));
    forward_post(&state, &path, json!({ "request": request })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_settings(state: State<'_, SidecarState>) -> Result<Value, String> {
    forward_get(&state, "/api/modules/changes/jira/settings").await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_save_settings(
    enabled: bool,
    email: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    forward_put(
        &state,
        "/api/modules/changes/jira/settings",
        json!({ "enabled": enabled, "email": email }),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_save_token(
    host: String,
    token: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    forward_post(
        &state,
        "/api/modules/changes/jira/token",
        json!({ "host": host, "token": token }),
    )
    .await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_status(
    repo_id: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    forward_get(&state, &format!("{}/jira/status", repo_changes_path(&repo_id))).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_ticket(
    repo_id: String,
    system: String,
    key: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!(
        "{}/jira/{}/tickets/{}",
        repo_changes_path(&repo_id),
        encode(&system),
        encode(&key)
    );
    forward_get(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_transitions(
    repo_id: String,
    system: String,
    key: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!(
        "{}/jira/{}/tickets/{}/transitions",
        repo_changes_path(&repo_id),
        encode(&system),
        encode(&key)
    );
    forward_get(&state, &path).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_move(
    repo_id: String,
    system: String,
    key: String,
    transition: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!(
        "{}/jira/{}/tickets/{}/move",
        repo_changes_path(&repo_id),
        encode(&system),
        encode(&key)
    );
    forward_post(&state, &path, json!({ "transition": transition })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_save_site(
    repo_id: String,
    system: String,
    host: String,
    project: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!(
        "{}/jira/{}/site",
        repo_changes_path(&repo_id),
        encode(&system)
    );
    forward_put(&state, &path, json!({ "host": host, "project": project })).await
}

#[tauri::command(rename_all = "camelCase")]
async fn repo_changes_jira_whoami(
    repo_id: String,
    system: String,
    state: State<'_, SidecarState>,
) -> Result<Value, String> {
    let path = format!(
        "{}/jira/{}/whoami",
        repo_changes_path(&repo_id),
        encode(&system)
    );
    forward_get(&state, &path).await
}

// --- Desktop settings commands (sidecar URL & Knowledge Base folder configuration) ---

#[tauri::command]
fn desktop_get_settings(state: State<'_, SidecarState>) -> DesktopSettingsSnapshot {
    state.snapshot()
}

#[tauri::command]
fn desktop_save_settings(
    settings: DesktopSettings,
    app: AppHandle,
    state: State<'_, SidecarState>,
) -> Result<DesktopSettingsSnapshot, String> {
    state.apply_settings(&app, settings)
}

#[tauri::command]
fn desktop_reset_settings(
    app: AppHandle,
    state: State<'_, SidecarState>,
) -> Result<DesktopSettingsSnapshot, String> {
    state.apply_settings(&app, DesktopSettings::default())
}

#[tauri::command(rename_all = "camelCase")]
async fn desktop_test_sidecar(
    url: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<SidecarTestResult, String> {
    let candidate = match url.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
        Some(custom) => {
            let validated = validate_settings(&DesktopSettings {
                sidecar_url: custom,
                ..Default::default()
            })?;
            validated.sidecar_url
        }
        None => state.base_url(),
    };

    let health_url = format!("{candidate}/healthz");
    match state
        .client
        .get(&health_url)
        .timeout(Duration::from_secs(4))
        .send()
        .await
    {
        Ok(resp) => {
            let status = resp.status();
            let reachable = status.is_success();
            Ok(SidecarTestResult {
                reachable,
                url: candidate,
                status_code: Some(status.as_u16()),
                detail: if reachable {
                    format!("Healthy ({status}) at {health_url}")
                } else {
                    format!("Endpoint responded with {status} at {health_url}")
                },
            })
        }
        Err(err) => Ok(SidecarTestResult {
            reachable: false,
            url: candidate,
            status_code: None,
            detail: format!("Could not reach {health_url}: {err}"),
        }),
    }
}

// --- Desktop-native Knowledge Base commands (direct local folder sync for Claude Desktop / Code) ---

#[tauri::command]
fn knowledge_sidecar_url(state: State<'_, SidecarState>) -> String {
    state.base_url()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncWorkspaceArgs {
    workspace_name: String,
    system_ids: Vec<String>,
    article_ids: Option<Vec<String>>,
    target_dir: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncWorkspaceResult {
    target_dir: String,
    file_count: usize,
    workspace_name: String,
}

#[tauri::command]
async fn knowledge_sync_workspace(
    args: SyncWorkspaceArgs,
    state: State<'_, SidecarState>,
) -> Result<SyncWorkspaceResult, String> {
    let url = format!("{}/api/modules/knowledge/bundles/download", state.base_url());
    let resp = state
        .client
        .post(&url)
        .json(&json!({
            "workspaceName": args.workspace_name,
            "systemIds": args.system_ids,
            "articleIds": args.article_ids.unwrap_or_default(),
        }))
        .send()
        .await
        .map_err(|e| format!("Failed to fetch workspace ZIP from sidecar: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Sidecar bundle download returned {}", resp.status()));
    }

    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("Failed to read workspace ZIP bytes: {e}"))?;

    let target_path = match args.target_dir.filter(|s| !s.trim().is_empty()) {
        Some(custom) => PathBuf::from(custom),
        None => state.effective_workspace_root().join(slugify(&args.workspace_name)),
    };

    let file_count = extract_zip_safely(&bytes, &target_path)?;
    Ok(SyncWorkspaceResult {
        target_dir: target_path.to_string_lossy().to_string(),
        file_count,
        workspace_name: args.workspace_name,
    })
}

#[tauri::command(rename_all = "camelCase")]
async fn knowledge_check_local_dir(target_dir: String, state: State<'_, SidecarState>) -> Result<Value, String> {
    let manifest_path = PathBuf::from(&target_dir).join("workspace-manifest.json");
    let raw = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Could not read {}: {e}", manifest_path.display()))?;
    let parsed: Value = serde_json::from_str(&raw).map_err(|e| format!("Invalid workspace-manifest.json: {e}"))?;
    let systems = parsed
        .get("systems")
        .cloned()
        .ok_or_else(|| "workspace-manifest.json is missing a 'systems' array".to_string())?;
    forward_post(&state, "/api/modules/knowledge/freshness", json!({ "systems": systems })).await
}

#[tauri::command(rename_all = "camelCase")]
fn knowledge_open_folder(target_dir: String) -> Result<(), String> {
    let path = PathBuf::from(&target_dir);
    if !path.exists() {
        return Err(format!("Folder does not exist: {}", path.display()));
    }
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        c.arg(&path);
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        c.arg(&path);
        c
    };
    #[cfg(all(unix, not(target_os = "macos")))]
    let mut cmd = {
        let mut c = std::process::Command::new("xdg-open");
        c.arg(&path);
        c
    };
    cmd.spawn()
        .map_err(|e| format!("Failed to open folder {}: {e}", path.display()))?;
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchAssistantResult {
    assistant_name: String,
    command: String,
    target_dir: String,
}

#[tauri::command(rename_all = "camelCase")]
fn knowledge_launch_assistant(
    target_dir: String,
    command_override: Option<String>,
    state: State<'_, SidecarState>,
) -> Result<LaunchAssistantResult, String> {
    let path = PathBuf::from(&target_dir);
    if !path.exists() {
        return Err(format!("Knowledge Base folder does not exist: {}", path.display()));
    }
    let (assistant_name, default_cmd) = state.effective_assistant();
    let template = command_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(default_cmd);

    let (program, args) = parse_launch_command(&template, &path)?;
    std::process::Command::new(&program)
        .args(&args)
        .current_dir(&path)
        .spawn()
        .map_err(|e| format!("Failed to launch {assistant_name} using '{template}' in {}: {e}", path.display()))?;

    Ok(LaunchAssistantResult {
        assistant_name,
        command: template,
        target_dir: path.to_string_lossy().to_string(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let sidecar_state = spawn_sidecar(app.handle())?;
            app.manage(sidecar_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            deployment_brand,
            deployment_modules,
            auth_me,
            gate_submit,
            gate_list,
            gate_get,
            gate_decide,
            gate_retry_effect,
            catalog_list,
            catalog_get,
            catalog_history,
            catalog_propose,
            catalog_upstream,
            catalog_save_upstream,
            catalog_check_upstream,
            catalog_pull_upstream,
            sidecar_fetch,
            knowledge_overview,
            knowledge_system,
            knowledge_diff,
            knowledge_search,
            knowledge_freshness,
            knowledge_draft,
            knowledge_register_source,
            knowledge_update_distribution,
            knowledge_check_upstream,
            knowledge_pull_upstream,
            agent_runs_list,
            agent_runs_catalog,
            agent_runs_validate,
            agent_runs_preview,
            agent_runs_start,
            agent_runs_answer,
            agent_runs_decide,
            agent_runs_say,
            agent_runs_cancel,
            repo_changes_list_repos,
            repo_changes_clone_repo,
            repo_changes_ready,
            repo_changes_repo,
            repo_changes_show,
            repo_changes_context,
            repo_changes_diff,
            repo_changes_set,
            repo_changes_delete,
            repo_changes_check,
            repo_changes_run_spec,
            repo_changes_jira_settings,
            repo_changes_jira_save_settings,
            repo_changes_jira_save_token,
            repo_changes_jira_status,
            repo_changes_jira_ticket,
            repo_changes_jira_transitions,
            repo_changes_jira_move,
            repo_changes_jira_save_site,
            repo_changes_jira_whoami,
            desktop_get_settings,
            desktop_save_settings,
            desktop_reset_settings,
            desktop_test_sidecar,
            knowledge_sidecar_url,
            knowledge_sync_workspace,
            knowledge_check_local_dir,
            knowledge_open_folder,
            knowledge_launch_assistant,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build Tauri desktop application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::ExitRequested { .. } | RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<SidecarState>() {
                state.shutdown();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_deployment_prefix_and_blocks_traversal() {
        assert_eq!(deployment_prefix(None).unwrap(), "/deployment");
        assert_eq!(
            deployment_prefix(Some("support-example".to_string())).unwrap(),
            "/deployments/support-example"
        );
        assert!(deployment_prefix(Some("../etc".to_string())).is_err());
    }

    #[test]
    fn sidecar_fetch_reaches_only_workflow_engine_paths() {
        assert!(is_engine_path("/api/modules/workflows/v1/entities"));
        assert!(is_engine_path("/api/workflows/drafts"));
        assert!(!is_engine_path("/api/gate/submissions/gate-1/decide"));
        assert!(!is_engine_path("/api/modules/knowledge/overview"));
        assert!(!is_engine_path("/api/modules/workflows/../../gate/submissions"));
        assert!(!is_engine_path("https://example.test/api/modules/workflows/v1"));
    }
}
