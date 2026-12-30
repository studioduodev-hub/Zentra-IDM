pub mod bridge;
pub mod engine;
pub mod security;
pub mod storage;

use chrono::TimeZone;
use engine::media::{self, MediaInfoResult, MediaToolsStatus};
use engine::{ControlSignal, DownloadEngine, EngineConfig, ProbeResult};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::{Database, DownloadRecord};
use sysinfo::{Disks, System};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, TrayIconBuilder, TrayIconEvent},
    window::Color,
    AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use uuid::Uuid;

pub const TRAY_ID: &str = "main-tray";
const TRAY_IDLE_PNG: &[u8] = include_bytes!("../icons/tray-idle.png");
const TRAY_DL_1_PNG: &[u8] = include_bytes!("../icons/tray-downloading.png");
const TRAY_DL_2_PNG: &[u8] = include_bytes!("../icons/tray-downloading-2.png");
const TRAY_PAUSED_PNG: &[u8] = include_bytes!("../icons/tray-paused.png");
const TRAY_ERROR_PNG: &[u8] = include_bytes!("../icons/tray-error.png");

pub struct AppState {
    pub db: Arc<Database>,
    pub engine: Arc<DownloadEngine>,
    pub media_registry: Arc<media::MediaRegistry>,
    pub sys: Mutex<System>,
    pub tray_status: Arc<AtomicU8>,
    pub pending_popup: Mutex<Option<bridge::BridgeDownloadPopupPayload>>,
    pub pending_done: Mutex<Vec<DownloadRecord>>,
    pub notified_done_ids: Mutex<HashSet<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: String,
    pub notes: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChecksumResult {
    pub ok: bool,
    pub sha256: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DefenderScanResult {
    pub available: bool,
    pub clean: bool,
    pub message: String,
}

fn is_newer_semver(current: &str, latest: &str) -> bool {
    let parse = |s: &str| -> Vec<u64> {
        s.trim()
            .trim_start_matches('v')
            .split(|c: char| !c.is_ascii_digit())
            .filter(|p| !p.is_empty())
            .filter_map(|p| p.parse::<u64>().ok())
            .collect()
    };
    let c = parse(current);
    let l = parse(latest);
    for i in 0..c.len().max(l.len()) {
        let cv = *c.get(i).unwrap_or(&0);
        let lv = *l.get(i).unwrap_or(&0);
        if lv > cv {
            return true;
        }
        if lv < cv {
            return false;
        }
    }
    false
}

#[tauri::command]
fn close_splash_and_show_main(app: AppHandle) {
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
    if let Some(splash) = app.get_webview_window("splash") {
        let _ = splash.destroy();
    }
}

#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    let parsed = security::validate_http_url(&url).map_err(|e| e.to_string())?;
    let target = parsed.to_string();
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", &target])
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Could not open browser: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
async fn check_for_updates() -> UpdateCheckResult {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let fallback_url = "https://github.com/studioduodev-hub/Zentra-IDM/releases".to_string();
    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .user_agent("Zentra-IDM/0.3.0")
        .build()
    {
        Ok(c) => c,
        Err(err) => {
            return UpdateCheckResult {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: fallback_url,
                notes: None,
                error: Some(err.to_string()),
            };
        }
    };

    let resp = match client
        .get("https://api.github.com/repos/studioduodev-hub/Zentra-IDM/releases/latest")
        .send()
        .await
    {
        Ok(r) => r,
        Err(_) => {
            return UpdateCheckResult {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: fallback_url,
                notes: None,
                error: Some("Could not reach GitHub. Check your internet connection.".to_string()),
            };
        }
    };

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return UpdateCheckResult {
            current_version: current.clone(),
            latest_version: Some(current),
            update_available: false,
            release_url: fallback_url,
            notes: Some("No public release tags published yet — you're on the latest Beta.".to_string()),
            error: None,
        };
    }

    if !resp.status().is_success() {
        return UpdateCheckResult {
            current_version: current,
            latest_version: None,
            update_available: false,
            release_url: fallback_url,
            notes: None,
            error: Some(format!("GitHub returned HTTP {}", resp.status().as_u16())),
        };
    }

    let body_text = match resp.text().await {
        Ok(t) => t,
        Err(_) => {
            return UpdateCheckResult {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: fallback_url,
                notes: None,
                error: Some("Could not read release metadata.".to_string()),
            };
        }
    };
    let json: serde_json::Value = match serde_json::from_str(&body_text) {
        Ok(v) => v,
        Err(_) => {
            return UpdateCheckResult {
                current_version: current,
                latest_version: None,
                update_available: false,
                release_url: fallback_url,
                notes: None,
                error: Some("Could not parse release metadata.".to_string()),
            };
        }
    };

    let tag = json
        .get("tag_name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().trim_start_matches('v').to_string());
    let release_url = json
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .unwrap_or(fallback_url);
    let notes = json
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.lines().take(6).collect::<Vec<_>>().join("\n"));
    let update_available = tag
        .as_deref()
        .map(|t| is_newer_semver(&current, t))
        .unwrap_or(false);

    UpdateCheckResult {
        current_version: current,
        latest_version: tag,
        update_available,
        release_url,
        notes,
        error: None,
    }
}

#[tauri::command]
async fn refresh_download_url(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    new_url: String,
) -> Result<DownloadRecord, String> {
    let parsed = security::validate_http_url(&new_url).map_err(|e| e.to_string())?;
    let host = parsed.host_str().unwrap_or("unknown").to_string();
    let rec = state
        .db
        .get_download(&id)?
        .ok_or_else(|| "Download record not found.".to_string())?;
    state.db.update_url(&id, parsed.as_str(), &host)?;
    state.db.log_event(Some(&id), "info", "Download URL refreshed by user.");
    engine::emit_updated(&app, &state.db, &id);
    Ok(state.db.get_download(&id)?.unwrap_or(rec))
}

#[tauri::command]
async fn verify_file_checksum(path: String) -> ChecksumResult {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return ChecksumResult {
            ok: false,
            sha256: None,
            error: Some("File not found on disk.".to_string()),
        };
    }

    #[cfg(target_os = "windows")]
    let out = {
        use std::os::windows::process::CommandExt;
        tokio::process::Command::new("certutil")
            .args(["-hashfile", &path, "SHA256"])
            .creation_flags(0x08000000)
            .output()
            .await
    };
    #[cfg(target_os = "macos")]
    let out = tokio::process::Command::new("shasum")
        .args(["-a", "256", &path])
        .output()
        .await;
    #[cfg(target_os = "linux")]
    let out = tokio::process::Command::new("sha256sum")
        .arg(&path)
        .output()
        .await;

    match out {
        Ok(o) if o.status.success() => {
            let text = String::from_utf8_lossy(&o.stdout);
            let hash = text
                .lines()
                .flat_map(|line| line.split_whitespace())
                .find(|tok| tok.len() == 64 && tok.chars().all(|c| c.is_ascii_hexdigit()))
                .map(|s| s.to_ascii_lowercase());
            if let Some(h) = hash {
                ChecksumResult {
                    ok: true,
                    sha256: Some(h),
                    error: None,
                }
            } else {
                ChecksumResult {
                    ok: false,
                    sha256: None,
                    error: Some("Could not parse SHA-256 output.".to_string()),
                }
            }
        }
        Ok(o) => ChecksumResult {
            ok: false,
            sha256: None,
            error: Some(String::from_utf8_lossy(&o.stderr).trim().to_string()),
        },
        Err(err) => ChecksumResult {
            ok: false,
            sha256: None,
            error: Some(format!("Checksum tool unavailable: {err}")),
        },
    }
}

#[tauri::command]
async fn scan_with_defender(path: String) -> DefenderScanResult {
    let p = PathBuf::from(&path);
    if !p.is_file() {
        return DefenderScanResult {
            available: false,
            clean: false,
            message: "File not found on disk.".to_string(),
        };
    }

    #[cfg(target_os = "windows")]
    {
        let candidates = [
            r"C:\Program Files\Windows Defender\MpCmdRun.exe",
            r"C:\Program Files (x86)\Windows Defender\MpCmdRun.exe",
        ];
        let Some(mp) = candidates.iter().find(|c| PathBuf::from(c).is_file()) else {
            return DefenderScanResult {
                available: false,
                clean: false,
                message: "Windows Defender scanner not found on this PC.".to_string(),
            };
        };
        use std::os::windows::process::CommandExt;
        match tokio::process::Command::new(mp)
            .args(["-Scan", "-ScanType", "3", "-File", &path])
            .creation_flags(0x08000000)
            .output()
            .await
        {
            Ok(o) if o.status.code() == Some(0) => DefenderScanResult {
                available: true,
                clean: true,
                message: "Clean — no threats found by Windows Defender.".to_string(),
            },
            Ok(o) if o.status.code() == Some(2) => DefenderScanResult {
                available: true,
                clean: false,
                message: "Warning — Windows Defender detected a potential threat.".to_string(),
            },
            Ok(o) => DefenderScanResult {
                available: true,
                clean: false,
                message: format!("Defender returned code {:?}.", o.status.code()),
            },
            Err(err) => DefenderScanResult {
                available: false,
                clean: false,
                message: format!("Could not run Defender scan: {err}"),
            },
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        DefenderScanResult {
            available: false,
            clean: false,
            message: "Windows Defender scan is only available on Windows.".to_string(),
        }
    }
}

#[tauri::command]
fn get_pending_done(state: State<'_, AppState>) -> Vec<DownloadRecord> {
    state.pending_done.lock().ok().map(|g| g.clone()).unwrap_or_default()
}

#[tauri::command]
fn clear_pending_done(state: State<'_, AppState>) {
    if let Ok(mut g) = state.pending_done.lock() {
        g.clear();
    }
}

#[tauri::command]
fn close_done_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("done") {
        let _ = win.hide();
    }
}

#[tauri::command]
fn get_pending_popup(
    state: State<'_, AppState>,
) -> Option<bridge::BridgeDownloadPopupPayload> {
    state.pending_popup.lock().ok().and_then(|g| g.clone())
}

#[tauri::command]
fn clear_pending_popup(state: State<'_, AppState>) {
    if let Ok(mut g) = state.pending_popup.lock() {
        *g = None;
    }
}

#[tauri::command]
fn close_popup_window(app: AppHandle) {
    if let Some(win) = app.get_webview_window("popup") {
        let _ = win.hide();
    }
}

fn tray_bytes_for(status: u8, frame: u8) -> &'static [u8] {
    match status {
        1 => {
            if frame % 2 == 0 {
                TRAY_DL_1_PNG
            } else {
                TRAY_DL_2_PNG
            }
        }
        2 => TRAY_PAUSED_PNG,
        3 => TRAY_ERROR_PNG,
        _ => TRAY_IDLE_PNG,
    }
}

fn apply_tray_icon(app: &AppHandle, bytes: &'static [u8]) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(img) = tauri::image::Image::from_bytes(bytes) {
            let _ = tray.set_icon(Some(img));
        }
    }
}

#[tauri::command]
fn set_tray_status(
    app: AppHandle,
    state: State<'_, AppState>,
    status: String,
    tooltip: Option<String>,
) {
    let code: u8 = match status.as_str() {
        "downloading" => 1,
        "paused" => 2,
        "error" => 3,
        _ => 0,
    };
    state.tray_status.store(code, Ordering::Relaxed);
    apply_tray_icon(&app, tray_bytes_for(code, 0));
    if let (Some(tray), Some(text)) = (app.tray_by_id(TRAY_ID), tooltip) {
        let _ = tray.set_tooltip(Some(text));
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CpuUsageInfo {
    pub usage_percent: f32,
    pub core_count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: String,
    pub arch: String,
    pub default_download_dir: String,
    pub app_version: String,
    pub phase: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskSpaceInfo {
    pub mount_point: String,
    pub total_bytes: u64,
    pub available_bytes: u64,
    pub used_bytes: u64,
    pub used_percent: u8,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UrlCheckResult {
    pub valid: bool,
    pub normalized_url: Option<String>,
    pub host: Option<String>,
    pub suggested_filename: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartDownloadRequest {
    pub url: String,
    pub filename: String,
    pub folder: String,
    pub category: String,
    pub start_paused: bool,
    pub smart_sort: Option<bool>,
    pub scheduled_at: Option<String>,
    pub total_bytes: Option<u64>,
    pub accepts_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub content_type: Option<String>,
}

fn default_zentra_root() -> PathBuf {
    dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Zentra")
}

/// Ensures we never try to create relative paths (like `Downloads/Zentra`) inside
/// read-only `C:\Program Files\Zentra\`. Falls back safely to the user's Downloads dir.
fn resolve_download_root(raw_folder: &str) -> PathBuf {
    let trimmed = raw_folder.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("Downloads/Zentra")
        || trimmed.eq_ignore_ascii_case(r"Downloads\Zentra")
    {
        return default_zentra_root();
    }
    let p = PathBuf::from(trimmed);
    if !p.is_absolute() {
        return default_zentra_root();
    }
    p
}

fn ensure_writable_target_dir(
    raw_folder: &str,
    category: &str,
    smart_sort: bool,
) -> Result<PathBuf, String> {
    let preferred_root = resolve_download_root(raw_folder);
    let preferred_target = security::resolve_smart_folder(&preferred_root, category, smart_sort);
    if std::fs::create_dir_all(&preferred_target).is_ok() {
        return Ok(preferred_target);
    }

    let fallback_root = default_zentra_root();
    let fallback_smart = security::resolve_smart_folder(&fallback_root, category, smart_sort);
    if std::fs::create_dir_all(&fallback_smart).is_ok() {
        return Ok(fallback_smart);
    }
    if std::fs::create_dir_all(&fallback_root).is_ok() {
        return Ok(fallback_root);
    }
    if let Some(dl) = dirs::download_dir() {
        if std::fs::create_dir_all(&dl).is_ok() {
            return Ok(dl);
        }
    }
    Err("Could not create download folder. Please choose another folder in Settings.".to_string())
}

fn ensure_zentra_subfolders(root: &PathBuf) {
    let folders = [
        "Applications",
        "Videos",
        "Pictures",
        "Music",
        "Documents",
        "Games",
        "Others",
    ];
    for name in folders {
        let _ = std::fs::create_dir_all(root.join(name));
    }
}

#[tauri::command]
fn get_platform_info() -> PlatformInfo {
    let zentra_dir = default_zentra_root();
    ensure_zentra_subfolders(&zentra_dir);

    PlatformInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        default_download_dir: zentra_dir.to_string_lossy().to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        phase: "phase-3-smart-folders-media".to_string(),
    }
}

#[tauri::command]
fn get_disk_space_info(target_path: Option<String>) -> Option<DiskSpaceInfo> {
    let path_str = target_path
        .or_else(|| dirs::download_dir().map(|p| p.to_string_lossy().to_string()))
        .unwrap_or_default();

    let disks = Disks::new_with_refreshed_list();
    let mut best_match = None;
    let mut best_len = 0usize;

    for disk in &disks {
        let mount = disk.mount_point().to_string_lossy().to_string();
        if !path_str.is_empty()
            && path_str
                .to_lowercase()
                .starts_with(&mount.to_lowercase())
            && mount.len() > best_len
        {
            best_len = mount.len();
            best_match = Some(disk);
        }
    }

    let disk = best_match.or_else(|| disks.list().first())?;
    let total = disk.total_space();
    let available = disk.available_space();
    let used = total.saturating_sub(available);
    let used_percent = if total > 0 {
        ((used as f64 / total as f64) * 100.0).round().clamp(0.0, 100.0) as u8
    } else {
        0
    };

    Some(DiskSpaceInfo {
        mount_point: disk.mount_point().to_string_lossy().to_string(),
        total_bytes: total,
        available_bytes: available,
        used_bytes: used,
        used_percent,
    })
}

#[tauri::command]
fn get_system_cpu_usage(state: State<'_, AppState>) -> CpuUsageInfo {
    let mut sys = match state.sys.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    sys.refresh_cpu_usage();
    let usage = sys.global_cpu_usage().clamp(0.0, 100.0);
    let cores = sys.cpus().len();
    CpuUsageInfo {
        usage_percent: usage,
        core_count: cores,
    }
}

#[tauri::command]
fn validate_download_url(raw_url: String) -> UrlCheckResult {
    match security::validate_http_url(&raw_url) {
        Ok(parsed) => {
            let host = parsed.host_str().map(|s| s.to_string());
            let suggested_filename = security::extract_safe_filename_from_url(&parsed);
            UrlCheckResult {
                valid: true,
                normalized_url: Some(parsed.to_string()),
                host,
                suggested_filename: Some(suggested_filename),
                error: None,
            }
        }
        Err(err) => UrlCheckResult {
            valid: false,
            normalized_url: None,
            host: None,
            suggested_filename: None,
            error: Some(err.to_string()),
        },
    }
}

#[tauri::command]
fn sanitize_download_filename(name: String) -> String {
    security::sanitize_filename(&name)
}

#[tauri::command]
async fn probe_download_url(
    state: State<'_, AppState>,
    raw_url: String,
) -> Result<ProbeResult, String> {
    Ok(state.engine.probe_url(&raw_url).await)
}

#[tauri::command]
fn check_missing_files(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let items = state.db.list_downloads()?;
    let missing: Vec<String> = items
        .into_iter()
        .filter(|rec| {
            rec.deleted_at.is_none()
                && rec.status == "completed"
                && !rec.destination.trim().is_empty()
                && !PathBuf::from(&rec.destination).is_file()
        })
        .map(|rec| rec.id)
        .collect();
    Ok(missing)
}

#[tauri::command]
fn list_downloads(state: State<'_, AppState>) -> Result<Vec<DownloadRecord>, String> {
    state.db.list_downloads()
}

pub async fn queue_direct_download_internal(
    app: &AppHandle,
    request: StartDownloadRequest,
) -> Result<DownloadRecord, String> {
    // Never run raw HTTP GET on known video/media page URLs (saves HTML instead of MP4).
    if media::is_media_page_url(&request.url) && request.scheduled_at.as_deref().map(str::trim).unwrap_or("").is_empty() {
        return queue_media_download_internal(
            app,
            StartMediaDownloadRequest {
                url: request.url,
                filename: request.filename,
                folder: request.folder,
                category: if request.category.trim().is_empty() {
                    "videos".to_string()
                } else {
                    request.category
                },
                smart_sort: request.smart_sort,
                format_id: None,
            },
        )
        .await;
    }

    let state = app.state::<AppState>();
    let parsed = security::validate_http_url(&request.url).map_err(|e| e.to_string())?;
    let host = parsed.host_str().unwrap_or("unknown").to_string();
    let safe_name = security::sanitize_filename(&request.filename);

    let resolved_category = if request.category.trim().is_empty() {
        security::detect_category_from_filename(&safe_name).to_string()
    } else {
        request.category.trim().to_ascii_lowercase()
    };
    let smart_sort = request.smart_sort.unwrap_or(true);
    let target_dir = ensure_writable_target_dir(&request.folder, &resolved_category, smart_sort)?;

    // Pre-check available disk space when total file size is known.
    if let Some(required) = request.total_bytes.filter(|&b| b > 0) {
        if let Some(disk) = get_disk_space_info(Some(target_dir.to_string_lossy().to_string())) {
            let safety_margin: u64 = 16 * 1024 * 1024; // 16 MB cushion
            if disk.available_bytes < required.saturating_add(safety_margin) {
                let avail_mb = disk.available_bytes / (1024 * 1024);
                let need_mb = required / (1024 * 1024);
                return Err(format!(
                    "Not enough disk space ({avail_mb} MB free, need ~{need_mb} MB)."
                ));
            }
        }
    }

    let safe_dest = security::resolve_safe_destination(&target_dir, &safe_name)
        .ok_or_else(|| "Invalid destination path.".to_string())?;
    let final_dest = engine::resolve_non_conflicting_path(&safe_dest);
    let final_filename = final_dest
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&safe_name)
        .to_string();
    let temp_path = format!("{}.zentra.part", final_dest.to_string_lossy());

    let now = chrono::Utc::now().to_rfc3339();
    let parsed_schedule = request
        .scheduled_at
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .and_then(|s| {
            chrono::DateTime::parse_from_rfc3339(s)
                .map(|dt| dt.with_timezone(&chrono::Utc))
                .ok()
                .or_else(|| {
                    chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M")
                        .ok()
                        .and_then(|naive| {
                            chrono::Local
                                .from_local_datetime(&naive)
                                .single()
                                .map(|dt| dt.with_timezone(&chrono::Utc))
                        })
                })
        });
    let is_future_schedule = parsed_schedule
        .map(|dt| dt > chrono::Utc::now())
        .unwrap_or(false);
    let status = if request.start_paused {
        "paused".to_string()
    } else if is_future_schedule {
        "scheduled".to_string()
    } else {
        "queued".to_string()
    };
    let scheduled_at = if is_future_schedule {
        parsed_schedule.map(|dt| dt.to_rfc3339())
    } else {
        None
    };

    let record = DownloadRecord {
        id: Uuid::new_v4().to_string(),
        url: parsed.to_string(),
        host,
        safe_filename: final_filename,
        destination: final_dest.to_string_lossy().to_string(),
        temp_path,
        category: resolved_category,
        status,
        total_bytes: request.total_bytes,
        downloaded_bytes: 0,
        speed_bytes_per_sec: 0,
        accepts_ranges: request.accepts_ranges,
        etag: request.etag,
        last_modified: request.last_modified,
        content_type: request.content_type,
        priority: "normal".to_string(),
        queue_position: 999,
        scheduled_at,
        error_code: None,
        error_message: None,
        deleted_at: None,
        created_at: now.clone(),
        updated_at: now,
    };

    state.db.insert_download(&record)?;
    state.db.log_event(
        Some(&record.id),
        "added",
        if is_future_schedule {
            "Download scheduled by user."
        } else {
            "Download added."
        },
    );
    engine::emit_updated(app, &state.db, &record.id);

    if !request.start_paused && !is_future_schedule {
        state
            .engine
            .spawn_download(app.clone(), state.db.clone(), record.clone(), false)
            .await?;
    }

    Ok(state.db.get_download(&record.id)?.unwrap_or(record))
}

#[tauri::command]
async fn start_download(
    app: AppHandle,
    _state: State<'_, AppState>,
    request: StartDownloadRequest,
) -> Result<DownloadRecord, String> {
    queue_direct_download_internal(&app, request).await
}

#[tauri::command]
async fn pause_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let sent_http = state.engine.send_control(&id, ControlSignal::Pause).await;
    let sent_media = state
        .media_registry
        .send(&id, media::MediaSignal::Pause)
        .await;
    if !sent_http && !sent_media {
        state.db.update_status(&id, "paused", None, None)?;
        engine::emit_updated(&app, &state.db, &id);
    }
    Ok(())
}

#[tauri::command]
async fn resume_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let rec = state
        .db
        .get_download(&id)?
        .ok_or_else(|| "Download record not found.".to_string())?;
    if rec.status == "completed" {
        return Ok(());
    }
    if media::is_media_page_url(&rec.url) {
        let _ = state.db.update_status(&rec.id, "queued", None, None);
        engine::emit_updated(&app, &state.db, &rec.id);
        let db = state.db.clone();
        let registry = state.media_registry.clone();
        let app_clone = app.clone();
        let rec_clone = rec.clone();
        tauri::async_runtime::spawn(async move {
            if let Err((code, msg)) =
                media::run_ytdlp_download(&app_clone, &db, &registry, &rec_clone, None).await
            {
                let _ = db.update_status(&rec_clone.id, "failed", Some(&code), Some(&msg));
                db.log_event(Some(&rec_clone.id), "failed", &msg);
                engine::emit_updated(&app_clone, &db, &rec_clone.id);
            }
        });
        return Ok(());
    }
    state
        .engine
        .spawn_download(app, state.db.clone(), rec, true)
        .await
}

#[tauri::command]
async fn redownload_item(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<DownloadRecord, String> {
    let orig = state
        .db
        .get_download(&id)?
        .ok_or_else(|| "Download record not found.".to_string())?;

    // Save the re-download as a brand-new separate entry & non-conflicting file
    // (e.g. "file (1).png") so the original file stays completely safe and untouched.
    let target_folder = PathBuf::from(&orig.destination)
        .parent()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let use_smart_sort = target_folder.trim().is_empty();

    if media::is_media_page_url(&orig.url) {
        return queue_media_download_internal(
            &app,
            StartMediaDownloadRequest {
                url: orig.url,
                filename: orig.safe_filename,
                folder: target_folder,
                category: orig.category,
                smart_sort: Some(use_smart_sort),
                format_id: None,
            },
        )
        .await;
    }

    queue_direct_download_internal(
        &app,
        StartDownloadRequest {
            url: orig.url,
            filename: orig.safe_filename,
            folder: target_folder,
            category: orig.category,
            start_paused: false,
            smart_sort: Some(use_smart_sort),
            scheduled_at: None,
            total_bytes: orig.total_bytes,
            accepts_ranges: orig.accepts_ranges,
            etag: orig.etag,
            last_modified: orig.last_modified,
            content_type: orig.content_type,
        },
    )
    .await
}

#[tauri::command]
async fn cancel_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    delete_partial: bool,
) -> Result<(), String> {
    let rec_opt = state.db.get_download(&id)?;
    let sent_http = state.engine.send_control(&id, ControlSignal::Cancel).await;
    let sent_media = state
        .media_registry
        .send(&id, media::MediaSignal::Cancel)
        .await;
    if !sent_http && !sent_media {
        state.db.update_status(&id, "cancelled", None, None)?;
        engine::emit_updated(&app, &state.db, &id);
    }
    if delete_partial {
        if let Some(rec) = rec_opt {
            let p = PathBuf::from(&rec.temp_path);
            if p.exists() {
                let _ = tokio::fs::remove_file(&p).await;
            }
        }
    }
    Ok(())
}

#[tauri::command]
async fn pause_all_downloads(state: State<'_, AppState>) -> Result<usize, String> {
    let http_count = state.engine.pause_all().await;
    let media_count = state.media_registry.pause_all().await;
    Ok(http_count + media_count)
}

async fn remove_file_with_retry(path: &PathBuf) -> Result<bool, String> {
    if !path.is_file() {
        return Ok(false);
    }
    let mut last_err = String::new();
    for attempt in 0..4 {
        match tokio::fs::remove_file(path).await {
            Ok(()) => return Ok(true),
            Err(err) => {
                if err.kind() == std::io::ErrorKind::NotFound {
                    return Ok(false);
                }
                last_err = err.to_string();
                if attempt < 3 {
                    tokio::time::sleep(Duration::from_millis(120)).await;
                }
            }
        }
    }
    Err(last_err)
}

/// Removes the downloaded file, its `.part` file, and any sibling yt-dlp/segment
/// leftovers (`<stem>.f*.part`, `<stem>.seg*.part`, `<stem>.ytdl`, `<stem>.temp.*`).
async fn delete_download_files_from_disk(rec: &DownloadRecord) -> Result<(), String> {
    let dest = PathBuf::from(&rec.destination);
    let mut errors: Vec<String> = Vec::new();

    if let Err(err) = remove_file_with_retry(&dest).await {
        errors.push(format!(
            "Could not delete file (close it if open in Media Player): {err}"
        ));
    }

    let part = PathBuf::from(&rec.temp_path);
    if part != dest {
        let _ = remove_file_with_retry(&part).await;
    }

    // Clean up yt-dlp DASH fragments and segmented .part files with the same stem.
    if let (Some(parent), Some(stem)) = (
        dest.parent(),
        dest.file_stem().and_then(|s| s.to_str()).filter(|s| !s.is_empty()),
    ) {
        let fname = dest
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or_default();
        let dot_stem = format!("{stem}.");
        let dot_fname = format!("{fname}.");
        if let Ok(mut entries) = tokio::fs::read_dir(parent).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let p = entry.path();
                if !p.is_file() || p == dest {
                    continue;
                }
                let Some(name) = p.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                let is_temp_ext = name.ends_with(".part")
                    || name.ends_with(".ytdl")
                    || name.contains(".temp.");
                if !is_temp_ext {
                    continue;
                }
                let is_sibling = name.starts_with(&dot_fname)
                    || (name.starts_with(&dot_stem)
                        && (name.contains(".f")
                            || name.contains(".seg")
                            || name.ends_with(".part")
                            || name.ends_with(".ytdl")));
                if is_sibling {
                    let _ = remove_file_with_retry(&p).await;
                }
            }
        }
    }

    if let Some(first) = errors.into_iter().next() {
        return Err(first);
    }
    Ok(())
}

#[tauri::command]
async fn trash_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    delete_file: Option<bool>,
) -> Result<(), String> {
    let rec_opt = state.db.get_download(&id)?;
    let _ = state.engine.send_control(&id, ControlSignal::Cancel).await;
    let _ = state
        .media_registry
        .send(&id, media::MediaSignal::Cancel)
        .await;
    if delete_file.unwrap_or(false) {
        if let Some(rec) = rec_opt {
            delete_download_files_from_disk(&rec).await?;
        }
    }
    state.db.soft_delete_download(&id)?;
    engine::emit_updated(&app, &state.db, &id);
    Ok(())
}

#[tauri::command]
fn restore_download(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.db.restore_download(&id)?;
    engine::emit_updated(&app, &state.db, &id);
    Ok(())
}

#[tauri::command]
async fn empty_trash(
    state: State<'_, AppState>,
    delete_files: Option<bool>,
) -> Result<usize, String> {
    if delete_files.unwrap_or(false) {
        if let Ok(items) = state.db.list_trashed_records() {
            for rec in items {
                let _ = delete_download_files_from_disk(&rec).await;
            }
        }
    }
    state.db.empty_trash()
}

#[tauri::command]
async fn remove_download(
    state: State<'_, AppState>,
    id: String,
    delete_file: Option<bool>,
) -> Result<(), String> {
    let rec_opt = state.db.get_download(&id)?;
    let _ = state.engine.send_control(&id, ControlSignal::Cancel).await;
    let _ = state
        .media_registry
        .send(&id, media::MediaSignal::Cancel)
        .await;
    if delete_file.unwrap_or(false) {
        if let Some(rec) = rec_opt {
            delete_download_files_from_disk(&rec).await?;
        }
    }
    state.db.delete_download(&id)
}

#[tauri::command]
fn update_download_category(
    state: State<'_, AppState>,
    id: String,
    category: String,
) -> Result<(), String> {
    state.db.update_category(&id, &category)
}

#[tauri::command]
fn update_download_priority(
    state: State<'_, AppState>,
    id: String,
    priority: String,
) -> Result<(), String> {
    state.db.update_priority(&id, &priority)
}

#[tauri::command]
fn update_queue_order(state: State<'_, AppState>, ordered_ids: Vec<String>) -> Result<(), String> {
    state.db.update_queue_order(&ordered_ids)
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<Option<String>, String> {
    state.db.load_settings()
}

#[tauri::command]
fn save_settings(state: State<'_, AppState>, settings_json: String) -> Result<(), String> {
    state.db.save_settings(&settings_json)
}

#[tauri::command]
fn check_media_tools() -> MediaToolsStatus {
    media::check_media_tools()
}

#[tauri::command]
async fn fetch_media_formats(raw_url: String) -> Result<MediaInfoResult, String> {
    Ok(media::fetch_media_formats(&raw_url).await)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartMediaDownloadRequest {
    pub url: String,
    pub filename: String,
    pub folder: String,
    pub category: String,
    pub smart_sort: Option<bool>,
    pub format_id: Option<String>,
}

/// Shared helper called by both Tauri command `start_media_download` and the
/// loopback HTTP bridge `/api/media/download` (1-click "Best quality" from browser).
pub async fn queue_media_download_internal(
    app: &AppHandle,
    request: StartMediaDownloadRequest,
) -> Result<DownloadRecord, String> {
    let state = app.state::<AppState>();
    let parsed = security::validate_http_url(&request.url).map_err(|e| e.to_string())?;
    let host = parsed.host_str().unwrap_or("unknown").to_string();
    let safe_name = security::sanitize_filename(&request.filename);

    let resolved_category = if request.category.trim().is_empty() {
        security::detect_category_from_filename(&safe_name).to_string()
    } else {
        request.category.trim().to_ascii_lowercase()
    };
    let smart_sort = request.smart_sort.unwrap_or(true);
    let target_dir = ensure_writable_target_dir(&request.folder, &resolved_category, smart_sort)?;

    let safe_dest = security::resolve_safe_destination(&target_dir, &safe_name)
        .ok_or_else(|| "Invalid destination path.".to_string())?;
    let final_dest = engine::resolve_non_conflicting_path(&safe_dest);
    let final_filename = final_dest
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&safe_name)
        .to_string();

    let now = chrono::Utc::now().to_rfc3339();
    let record = DownloadRecord {
        id: Uuid::new_v4().to_string(),
        url: parsed.to_string(),
        host,
        safe_filename: final_filename,
        destination: final_dest.to_string_lossy().to_string(),
        temp_path: format!("{}.part", final_dest.to_string_lossy()),
        category: resolved_category,
        status: "queued".to_string(),
        total_bytes: None,
        downloaded_bytes: 0,
        speed_bytes_per_sec: 0,
        accepts_ranges: false,
        etag: None,
        last_modified: None,
        content_type: None,
        priority: "normal".to_string(),
        queue_position: 999,
        scheduled_at: None,
        error_code: None,
        error_message: None,
        deleted_at: None,
        created_at: now.clone(),
        updated_at: now,
    };

    state.db.insert_download(&record)?;
    state.db.log_event(Some(&record.id), "added", "Media download queued via yt-dlp.");
    engine::emit_updated(app, &state.db, &record.id);

    let db = state.db.clone();
    let registry = state.media_registry.clone();
    let app_clone = app.clone();
    let rec_clone = record.clone();
    let format_id = request.format_id.clone();

    tauri::async_runtime::spawn(async move {
        if let Err((code, msg)) =
            media::run_ytdlp_download(&app_clone, &db, &registry, &rec_clone, format_id.as_deref())
                .await
        {
            let _ = db.update_status(&rec_clone.id, "failed", Some(&code), Some(&msg));
            db.log_event(Some(&rec_clone.id), "failed", &msg);
            engine::emit_updated(&app_clone, &db, &rec_clone.id);
        }
    });

    Ok(record)
}

#[tauri::command]
async fn start_media_download(
    app: AppHandle,
    _state: State<'_, AppState>,
    request: StartMediaDownloadRequest,
) -> Result<DownloadRecord, String> {
    queue_media_download_internal(&app, request).await
}

#[tauri::command]
async fn update_engine_config(
    state: State<'_, AppState>,
    config: EngineConfig,
) -> Result<(), String> {
    state.engine.update_config(config).await;
    Ok(())
}

#[cfg(target_os = "windows")]
const WIN_RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const WIN_APPROVED_KEY: &str =
    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(target_os = "windows")]
fn win_reg_exe() -> PathBuf {
    if let Ok(root) = std::env::var("SystemRoot") {
        let p = PathBuf::from(root).join("System32").join("reg.exe");
        if p.exists() {
            return p;
        }
    }
    PathBuf::from("reg.exe")
}

#[cfg(target_os = "windows")]
fn win_clean_exe_path(exe_str: &str) -> &str {
    exe_str.strip_prefix(r"\\?\").unwrap_or(exe_str)
}

#[cfg(target_os = "windows")]
fn win_query_run_value() -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new(win_reg_exe())
        .raw_arg(format!(r#"query "{WIN_RUN_KEY}" /v Zentra"#))
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).to_string())
}

#[cfg(target_os = "windows")]
fn win_is_task_manager_disabled() -> bool {
    use std::os::windows::process::CommandExt;
    let out = match std::process::Command::new(win_reg_exe())
        .raw_arg(format!(r#"query "{WIN_APPROVED_KEY}" /v Zentra"#))
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        Ok(o) if o.status.success() => o,
        _ => return false,
    };
    let text = String::from_utf8_lossy(&out.stdout);
    // REG_BINARY line starts with 02 (enabled) or 03 (disabled in Windows 11 Task Manager).
    for line in text.lines() {
        if let Some(pos) = line.find("REG_BINARY") {
            let hex = line[pos + "REG_BINARY".len()..].trim();
            if let Some(first_two) = hex.get(0..2) {
                return first_two == "03" || first_two == "01" || first_two == "05";
            }
        }
    }
    false
}

#[cfg(target_os = "windows")]
fn win_write_run_entry(exe_str: &str, clear_approved: bool) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let clean = win_clean_exe_path(exe_str);
    let escaped = clean.replace('"', r#"\""#);
    let add_args = format!(
        r#"add "{WIN_RUN_KEY}" /v Zentra /t REG_SZ /d "\"{escaped}\" --background" /f"#
    );
    let out = std::process::Command::new(win_reg_exe())
        .raw_arg(&add_args)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Could not update Windows startup entry: {e}"))?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let detail = if !err.is_empty() { err } else { stdout };
        return Err(if detail.is_empty() {
            "Windows rejected the startup registration.".to_string()
        } else {
            format!("Windows rejected startup registration: {detail}")
        });
    }
    if clear_approved {
        let _ = std::process::Command::new(win_reg_exe())
            .raw_arg(format!(r#"delete "{WIN_APPROVED_KEY}" /v Zentra /f"#))
            .creation_flags(CREATE_NO_WINDOW)
            .output();
    }
    if win_query_run_value().is_none() {
        return Err("Startup entry was not saved to Windows registry.".to_string());
    }
    Ok(())
}

fn ensure_autostart_on_launch(wants_startup: bool) {
    if !wants_startup {
        return;
    }
    let exe_str = match std::env::current_exe() {
        Ok(p) => p.to_string_lossy().to_string(),
        Err(_) => return,
    };

    #[cfg(target_os = "windows")]
    {
        let clean = win_clean_exe_path(&exe_str);
        let expected_lower = format!("\"{clean}\" --background").to_lowercase();
        let needs_write = match win_query_run_value() {
            Some(existing) => !existing.to_lowercase().contains(&expected_lower),
            None => true,
        };
        if needs_write {
            // Preserve user's Task Manager Enabled/Disabled toggle if already set.
            let _ = win_write_run_entry(&exe_str, false);
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = exe_str;
        if !get_autostart() {
            let _ = set_autostart(true);
        }
    }
}

#[tauri::command]
fn get_autostart() -> bool {
    #[cfg(target_os = "windows")]
    {
        return win_query_run_value().is_some() && !win_is_task_manager_disabled();
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = dirs::home_dir() {
            return home
                .join("Library/LaunchAgents/app.zentra.desktop.plist")
                .exists();
        }
        return false;
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(cfg) = dirs::config_dir() {
            return cfg.join("autostart/zentra.desktop").exists();
        }
        return false;
    }
}

#[tauri::command]
fn set_autostart(enabled: bool) -> Result<(), String> {
    let exe = std::env::current_exe()
        .map_err(|e| format!("Could not resolve executable path: {e}"))?;
    let exe_str = exe.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if enabled {
            return win_write_run_entry(&exe_str, true);
        }
        let _ = std::process::Command::new(win_reg_exe())
            .raw_arg(format!(r#"delete "{WIN_RUN_KEY}" /v Zentra /f"#))
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("Could not remove Windows startup entry: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let home = dirs::home_dir().ok_or_else(|| "Home directory not found.".to_string())?;
        let agents_dir = home.join("Library/LaunchAgents");
        let plist_path = agents_dir.join("app.zentra.desktop.plist");
        if enabled {
            std::fs::create_dir_all(&agents_dir)
                .map_err(|e| format!("Could not create LaunchAgents dir: {e}"))?;
            let plist = format!(
                "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict><key>Label</key><string>app.zentra.desktop</string><key>ProgramArguments</key><array><string>{}</string><string>--background</string></array><key>RunAtLoad</key><true/></dict></plist>\n",
                exe_str.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
            );
            std::fs::write(&plist_path, plist)
                .map_err(|e| format!("Could not write LaunchAgent plist: {e}"))?;
        } else if plist_path.exists() {
            let _ = std::fs::remove_file(&plist_path);
        }
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let cfg = dirs::config_dir().ok_or_else(|| "Config directory not found.".to_string())?;
        let dir = cfg.join("autostart");
        let desktop_path = dir.join("zentra.desktop");
        if enabled {
            std::fs::create_dir_all(&dir)
                .map_err(|e| format!("Could not create autostart dir: {e}"))?;
            let content = format!(
                "[Desktop Entry]\nType=Application\nName=Zentra\nExec=\"{exe_str}\" --background\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"
            );
            std::fs::write(&desktop_path, content)
                .map_err(|e| format!("Could not write autostart entry: {e}"))?;
        } else if desktop_path.exists() {
            let _ = std::fs::remove_file(&desktop_path);
        }
        return Ok(());
    }
}

#[tauri::command]
fn open_download_file(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err("File not found on disk.".to_string());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Use cmd /C start "" "<file>" with CREATE_NO_WINDOW so images open in Photos,
        // videos play in Media Player, PDFs open in reader, installers launch directly.
        let clean = p.to_string_lossy().to_string();
        let clean_no_prefix = clean.strip_prefix(r"\\?\").unwrap_or(&clean);
        let escaped = clean_no_prefix.replace('"', r#"\""#);
        std::process::Command::new("cmd")
            .raw_arg(format!(r#"/C start "" "{escaped}""#))
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Could not open file: {e}"))?;
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Could not open file: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Could not open file: {e}"))?;
        return Ok(());
    }
}

#[tauri::command]
fn open_download_folder(path: String) -> Result<(), String> {
    let p = PathBuf::from(&path);
    let target_dir = if p.is_dir() {
        p.clone()
    } else {
        p.parent()
            .map(|parent| parent.to_path_buf())
            .ok_or_else(|| "Folder path not found.".to_string())?
    };

    #[cfg(target_os = "windows")]
    {
        if p.is_file() {
            std::process::Command::new("explorer")
                .arg("/select,")
                .arg(&p)
                .spawn()
                .map_err(|e| format!("Could not open folder: {e}"))?;
        } else {
            std::process::Command::new("explorer")
                .arg(&target_dir)
                .spawn()
                .map_err(|e| format!("Could not open folder: {e}"))?;
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = std::process::Command::new("open");
        if p.is_file() {
            cmd.arg("-R").arg(&p);
        } else {
            cmd.arg(&target_dir);
        }
        cmd.spawn()
            .map_err(|e| format!("Could not open folder: {e}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&target_dir)
            .spawn()
            .map_err(|e| format!("Could not open folder: {e}"))?;
        return Ok(());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| {
                    dirs::data_local_dir()
                        .unwrap_or_else(std::env::temp_dir)
                        .join("zentra")
                });
            ensure_zentra_subfolders(&default_zentra_root());
            let db_path = data_dir.join("zentra.db");
            let db = Arc::new(Database::open(&db_path)?);
            let saved_settings_val = db
                .load_settings()
                .ok()
                .flatten()
                .and_then(|json| serde_json::from_str::<serde_json::Value>(&json).ok());
            let wants_startup = saved_settings_val
                .as_ref()
                .and_then(|v| v.get("startWithSystem").and_then(|b| b.as_bool()))
                .unwrap_or(true);
            let wants_splash = saved_settings_val
                .as_ref()
                .and_then(|v| v.get("showSplashOnStartup").and_then(|b| b.as_bool()))
                .unwrap_or(true);
            ensure_autostart_on_launch(wants_startup);
            let engine = Arc::new(DownloadEngine::new()?);
            let mut sys = System::new();
            sys.refresh_cpu_usage();

            let media_registry = Arc::new(media::MediaRegistry::new());
            let tray_status = Arc::new(AtomicU8::new(0));
            app.manage(AppState {
                db,
                engine,
                media_registry,
                sys: Mutex::new(sys),
                tray_status: tray_status.clone(),
                pending_popup: Mutex::new(None),
                pending_done: Mutex::new(Vec::new()),
                notified_done_ids: Mutex::new(HashSet::new()),
            });
            bridge::spawn_bridge_server(app.handle().clone());
            bridge::spawn_http_bridge_server(app.handle().clone());

            // Launch 100% silently in System Tray when started at OS login (`visible: false` prevents any flash).
            let is_background = std::env::args().any(|a| a == "--background");
            if is_background {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            } else if wants_splash {
                let splash_built = WebviewWindowBuilder::new(
                    app,
                    "splash",
                    WebviewUrl::App("index.html?window=splash".into()),
                )
                .title("Zentra IDM")
                .inner_size(480.0, 280.0)
                .resizable(false)
                .decorations(false)
                .always_on_top(true)
                .center()
                .focused(true)
                .background_color(Color(13, 15, 18, 255))
                .build();

                if splash_built.is_ok() {
                    // Safety net: ensure main window ALWAYS appears even if splash WebView stalls.
                    let splash_handle = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(3800)).await;
                        if let Some(main) = splash_handle.get_webview_window("main") {
                            if !main.is_visible().unwrap_or(false) {
                                let _ = main.unminimize();
                                let _ = main.show();
                                let _ = main.set_focus();
                            }
                        }
                        if let Some(splash) = splash_handle.get_webview_window("splash") {
                            let _ = splash.destroy();
                        }
                    });
                } else if let Some(window) = app.get_webview_window("main") {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            } else if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }

            // System tray: keep Zentra running quietly in the background
            let show_item = MenuItem::with_id(app, "show", "Open Zentra", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit Zentra", true, None::<&str>)?;
            let tray_menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::with_id(TRAY_ID)
                .menu(&tray_menu)
                .tooltip("Zentra — Download Manager")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "quit" => app.exit(0),
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        ..
                    } = event
                    {
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                });
            if let Ok(idle_img) = tauri::image::Image::from_bytes(TRAY_IDLE_PNG) {
                tray_builder = tray_builder.icon(idle_img);
            } else if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            // Background scheduler: auto-start downloads when their scheduled time arrives.
            let sched_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(15)).await;
                    let state = sched_handle.state::<AppState>();
                    let list = match state.db.list_downloads() {
                        Ok(l) => l,
                        Err(_) => continue,
                    };
                    let now_utc = chrono::Utc::now();
                    for rec in list {
                        if rec.status != "scheduled" || rec.deleted_at.is_some() {
                            continue;
                        }
                        let due = rec
                            .scheduled_at
                            .as_deref()
                            .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                            .map(|dt| dt.with_timezone(&chrono::Utc) <= now_utc)
                            .unwrap_or(false);
                        if due {
                            let _ = state.db.update_status(&rec.id, "queued", None, None);
                            state.db.log_event(Some(&rec.id), "scheduled", "Scheduled start time reached.");
                            engine::emit_updated(&sched_handle, &state.db, &rec.id);
                            if media::is_media_page_url(&rec.url) {
                                let db = state.db.clone();
                                let registry = state.media_registry.clone();
                                let app_clone = sched_handle.clone();
                                let rec_clone = rec.clone();
                                tauri::async_runtime::spawn(async move {
                                    if let Err((code, msg)) =
                                        media::run_ytdlp_download(&app_clone, &db, &registry, &rec_clone, None).await
                                    {
                                        let _ = db.update_status(&rec_clone.id, "failed", Some(&code), Some(&msg));
                                        db.log_event(Some(&rec_clone.id), "failed", &msg);
                                        engine::emit_updated(&app_clone, &db, &rec_clone.id);
                                    }
                                });
                            } else {
                                let _ = state
                                    .engine
                                    .spawn_download(sched_handle.clone(), state.db.clone(), rec, false)
                                    .await;
                            }
                        }
                    }
                }
            });

            // Gentle 2-frame bounce animation for D4 only while downloading
            let anim_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let mut frame: u8 = 0;
                loop {
                    tokio::time::sleep(Duration::from_millis(700)).await;
                    if tray_status.load(Ordering::Relaxed) == 1 {
                        frame = frame.wrapping_add(1);
                        apply_tray_icon(&anim_handle, tray_bytes_for(1, frame));
                    }
                }
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing main window hides to system tray so downloads continue in background
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    let _ = window.hide();
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_platform_info,
            get_disk_space_info,
            get_system_cpu_usage,
            validate_download_url,
            sanitize_download_filename,
            probe_download_url,
            list_downloads,
            check_missing_files,
            start_download,
            pause_download,
            resume_download,
            redownload_item,
            cancel_download,
            pause_all_downloads,
            remove_download,
            trash_download,
            restore_download,
            empty_trash,
            get_pending_popup,
            clear_pending_popup,
            close_popup_window,
            get_pending_done,
            clear_pending_done,
            close_done_window,
            close_splash_and_show_main,
            open_external_url,
            check_for_updates,
            refresh_download_url,
            verify_file_checksum,
            scan_with_defender,
            update_download_category,
            update_download_priority,
            update_queue_order,
            get_settings,
            save_settings,
            update_engine_config,
            check_media_tools,
            fetch_media_formats,
            start_media_download,
            open_download_file,
            open_download_folder,
            get_autostart,
            set_autostart,
            set_tray_status,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Zentra");
}
