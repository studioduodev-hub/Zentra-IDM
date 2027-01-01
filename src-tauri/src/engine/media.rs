//! Optional `yt-dlp` + `ffmpeg` media integration for Zentra.
//!
//! Uses system-installed `yt-dlp` and `ffmpeg` binaries (never `ytdl-core`)
//! for authorized, non-DRM HTTP/HTTPS media downloads across Windows, macOS,
//! and Linux. All URLs are validated via `crate::security::validate_http_url`
//! and passed after `--` to prevent argument injection.

use crate::engine::{emit_updated, ProgressPayload};
use crate::security;
use crate::storage::{Database, DownloadRecord};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{watch, Mutex as TokioMutex};
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MediaSignal {
    Run,
    Pause,
    Cancel,
}

/// Tracks active `yt-dlp` downloads so Pause, Pause All, and Cancel immediately
/// terminate the process tree without overwriting status or auto-resuming.
#[derive(Default)]
pub struct MediaRegistry {
    active: TokioMutex<HashMap<String, (u64, watch::Sender<MediaSignal>)>>,
    next_token: std::sync::atomic::AtomicU64,
}

impl MediaRegistry {
    pub fn new() -> Self {
        Self {
            active: TokioMutex::new(HashMap::new()),
            next_token: std::sync::atomic::AtomicU64::new(1),
        }
    }

    pub async fn register(&self, id: &str) -> (u64, watch::Receiver<MediaSignal>) {
        let token = self
            .next_token
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (tx, rx) = watch::channel(MediaSignal::Run);
        let mut guard = self.active.lock().await;
        if let Some((_, prev)) = guard.insert(id.to_string(), (token, tx)) {
            let _ = prev.send(MediaSignal::Cancel);
        }
        (token, rx)
    }

    pub async fn send(&self, id: &str, signal: MediaSignal) -> bool {
        let guard = self.active.lock().await;
        if let Some((_, tx)) = guard.get(id) {
            tx.send(signal).is_ok()
        } else {
            false
        }
    }

    pub async fn pause_all(&self) -> usize {
        let guard = self.active.lock().await;
        let mut count = 0usize;
        for (_, tx) in guard.values() {
            if tx.send(MediaSignal::Pause).is_ok() {
                count += 1;
            }
        }
        count
    }

    pub async fn remove(&self, id: &str, token: u64) {
        let mut guard = self.active.lock().await;
        if guard.get(id).map(|(t, _)| *t) == Some(token) {
            guard.remove(id);
        }
    }
}

async fn kill_process_tree(child: &mut tokio::process::Child) {
    #[cfg(target_os = "windows")]
    if let Some(pid) = child.id() {
        let mut kill_cmd = std::process::Command::new("taskkill");
        kill_cmd.args(["/F", "/T", "/PID", &pid.to_string()]);
        use std::os::windows::process::CommandExt;
        kill_cmd.creation_flags(CREATE_NO_WINDOW);
        let _ = kill_cmd.status();
    }
    let _ = child.start_kill();
    let _ = tokio::time::timeout(std::time::Duration::from_secs(2), child.wait()).await;
}

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaToolsStatus {
    pub ytdlp_available: bool,
    pub ytdlp_version: Option<String>,
    pub ffmpeg_available: bool,
    pub ffmpeg_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaFormatOption {
    pub format_id: String,
    pub ext: String,
    pub label: String,
    pub height: Option<u64>,
    #[serde(default)]
    pub fps: Option<u64>,
    pub filesize: Option<u64>,
    pub has_video: bool,
    pub has_audio: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfoResult {
    pub valid: bool,
    pub title: Option<String>,
    pub uploader: Option<String>,
    pub host: Option<String>,
    pub duration_sec: Option<f64>,
    pub formats: Vec<MediaFormatOption>,
    pub error: Option<String>,
}

/// Resolves `yt-dlp` or `ffmpeg` even if Explorer/PATH hasn't refreshed on Windows/macOS/Linux.
fn resolve_tool_bin(tool: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    let exe_name = format!("{tool}.exe");
    #[cfg(not(target_os = "windows"))]
    let exe_name = tool.to_string();

    #[cfg(target_os = "windows")]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            let l = PathBuf::from(local);
            candidates.push(l.join("Python").join("bin").join(&exe_name));
            candidates.push(l.join("Microsoft").join("WinGet").join("Links").join(&exe_name));
            candidates.push(
                l.join("Programs")
                    .join("Python")
                    .join("Python313")
                    .join("Scripts")
                    .join(&exe_name),
            );
            candidates.push(
                l.join("Programs")
                    .join("Python")
                    .join("Python312")
                    .join("Scripts")
                    .join(&exe_name),
            );
            candidates.push(l.join("Programs").join(tool).join(&exe_name));
        }
        if let Ok(home) = std::env::var("USERPROFILE") {
            candidates.push(PathBuf::from(home).join("scoop").join("shims").join(&exe_name));
        }
        candidates.push(PathBuf::from(r"C:\ProgramData\chocolatey\bin").join(&exe_name));
        for c in candidates {
            if c.is_file() {
                return c;
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        let mut candidates = vec![
            PathBuf::from("/opt/homebrew/bin").join(&exe_name),
            PathBuf::from("/usr/local/bin").join(&exe_name),
            PathBuf::from("/usr/bin").join(&exe_name),
        ];
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join(".local/bin").join(&exe_name));
        }
        for c in candidates {
            if c.is_file() {
                return c;
            }
        }
    }

    PathBuf::from(exe_name)
}

fn tool_is_available(tool: &str, version_arg: &str) -> Option<String> {
    let bin = resolve_tool_bin(tool);
    let mut cmd = std::process::Command::new(bin);
    cmd.arg(version_arg);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.output()
        .ok()
        .filter(|o| o.status.success())
        .and_then(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .next()
                .map(|line| line.trim().to_string())
        })
        .filter(|s| !s.is_empty())
}

/// Returns true for known media page URLs (YouTube, Instagram, TikTok, etc.)
/// that must be downloaded via `yt-dlp` instead of raw HTTP GET.
pub fn is_media_page_url(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url.trim()) else {
        return false;
    };
    let Some(host) = parsed.host_str().map(|s| s.to_ascii_lowercase()) else {
        return false;
    };
    let h = host.trim_start_matches("www.");
    matches!(
        h,
        "youtu.be"
            | "youtube.com"
            | "m.youtube.com"
            | "music.youtube.com"
            | "vimeo.com"
            | "dailymotion.com"
            | "tiktok.com"
            | "instagram.com"
            | "facebook.com"
            | "fb.watch"
            | "fb.com"
            | "twitter.com"
            | "x.com"
            | "soundcloud.com"
            | "reddit.com"
            | "redd.it"
            | "v.redd.it"
            | "twitch.tv"
            | "clips.twitch.tv"
            | "bilibili.com"
            | "rumble.com"
            | "threads.net"
            | "bandcamp.com"
            | "mixcloud.com"
            | "kick.com"
            | "streamable.com"
    ) || h.ends_with(".youtube.com")
        || h.ends_with(".instagram.com")
        || h.ends_with(".tiktok.com")
        || h.ends_with(".facebook.com")
        || h.ends_with(".twitter.com")
        || h.ends_with(".x.com")
        || h.ends_with(".reddit.com")
        || h.ends_with(".vimeo.com")
        || h.ends_with(".twitch.tv")
}

/// Fast check for whether `yt-dlp` is available on this PC.
pub fn ytdlp_is_installed() -> bool {
    tool_is_available("yt-dlp", "--version").is_some()
}

/// Checks whether `yt-dlp` and `ffmpeg` are available on the user's PC.
pub fn check_media_tools() -> MediaToolsStatus {
    let ytdlp_version = tool_is_available("yt-dlp", "--version");
    let ffmpeg_version = tool_is_available("ffmpeg", "-version");

    MediaToolsStatus {
        ytdlp_available: ytdlp_version.is_some(),
        ytdlp_version,
        ffmpeg_available: ffmpeg_version.is_some(),
        ffmpeg_version,
    }
}

fn clean_error_snippet(raw: &str) -> Option<String> {
    let line = raw
        .lines()
        .map(|l| l.trim())
        .find(|l| l.starts_with("ERROR:") || l.to_lowercase().contains("error:"))
        .or_else(|| raw.lines().map(|l| l.trim()).find(|l| !l.is_empty()))?;
    let stripped = line
        .trim_start_matches("ERROR:")
        .trim_start_matches("error:")
        .trim();
    if stripped.is_empty() {
        return None;
    }
    let clipped: String = stripped.chars().take(160).collect();
    Some(clipped)
}

fn classify_media_error(raw: &str) -> (String, String) {
    let s = raw.to_lowercase();
    if s.contains("not a bot")
        || s.contains("sign in to confirm")
        || s.contains("confirm you’re not a bot")
        || s.contains("confirm you're not a bot")
        || s.contains("captcha")
    {
        return (
            "SITE_BLOCKED".to_string(),
            "Can't download this video — YouTube asked for sign-in / bot verification on this network.".to_string(),
        );
    }
    if s.contains("private video")
        || s.contains("video unavailable")
        || s.contains("has been removed")
        || s.contains("deleted")
    {
        return (
            "SITE_BLOCKED".to_string(),
            "Can't download — this video is unavailable or private.".to_string(),
        );
    }
    if s.contains("age")
        || s.contains("members-only")
        || s.contains("members only")
        || s.contains("sign in")
        || s.contains("login required")
    {
        return (
            "SITE_BLOCKED".to_string(),
            "Can't download — this video requires signing in.".to_string(),
        );
    }
    if s.contains("not available in your country") || s.contains("blocked it") {
        return (
            "SITE_BLOCKED".to_string(),
            "Can't download — this video is restricted in your region.".to_string(),
        );
    }
    if s.contains("permission denied")
        || s.contains("access is denied")
        || s.contains("read-only file system")
        || s.contains("eacces")
    {
        return (
            "PERMISSION_DENIED".to_string(),
            "Permission denied saving this video. Choose a writable folder (like Downloads) and check folder permissions.".to_string(),
        );
    }
    if s.contains("http error 403") || s.contains("forbidden") || s.contains("http error 401") {
        return (
            "SITE_BLOCKED".to_string(),
            "Access denied (HTTP 403) — the site blocked this video stream. Try updating yt-dlp or picking another quality.".to_string(),
        );
    }
    if s.contains("unable to extract")
        || s.contains("nsig")
        || s.contains("sabr")
        || s.contains("signature")
        || s.contains("requested format is not available")
        || s.contains("unsupported url")
    {
        return (
            "MEDIA_OUTDATED".to_string(),
            "Could not extract video stream — yt-dlp may be outdated or this format isn't available. Update yt-dlp and try again.".to_string(),
        );
    }
    if s.contains("429") || s.contains("too many requests") {
        return (
            "NETWORK_ERROR".to_string(),
            "Too many requests (HTTP 429) — wait a minute before trying again.".to_string(),
        );
    }
    if s.contains("timed out")
        || s.contains("503")
        || s.contains("dns")
        || s.contains("failed to resolve")
        || s.contains("connection reset")
        || s.contains("connection refused")
        || s.contains("network is unreachable")
        || s.contains("ssl")
        || s.contains("certificate")
    {
        return (
            "NETWORK_ERROR".to_string(),
            "Network error (DNS, timeout, or SSL) — check your internet connection or VPN/proxy.".to_string(),
        );
    }
    if let Some(snippet) = clean_error_snippet(raw) {
        return ("MEDIA_FAILED".to_string(), format!("Video error: {snippet}"));
    }
    (
        "MEDIA_FAILED".to_string(),
        "Can't download this video. Check the URL, internet connection, or update yt-dlp.".to_string(),
    )
}

fn friendly_media_error(raw: &str) -> String {
    classify_media_error(raw).1
}

/// Fetches available non-DRM formats for a validated HTTP/HTTPS URL via `yt-dlp -J`.
pub async fn fetch_media_formats(raw_url: &str) -> MediaInfoResult {
    let parsed = match security::validate_http_url(raw_url) {
        Ok(u) => u,
        Err(err) => {
            return MediaInfoResult {
                valid: false,
                title: None,
                uploader: None,
                host: None,
                duration_sec: None,
                formats: Vec::new(),
                error: Some(err.to_string()),
            };
        }
    };

    let host = parsed.host_str().map(|s| s.to_string());
    let mut probe_cmd = Command::new(resolve_tool_bin("yt-dlp"));
    probe_cmd
        .args(["-J", "--no-playlist", "--no-warnings", "--"])
        .arg(parsed.as_str())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    probe_cmd.creation_flags(CREATE_NO_WINDOW);

    let output = match probe_cmd.output().await {
        Ok(o) => o,
        Err(_) => {
            return MediaInfoResult {
                valid: false,
                title: None,
                uploader: None,
                host,
                duration_sec: None,
                formats: Vec::new(),
                error: Some("yt-dlp isn't installed on this PC. Install yt-dlp (and ffmpeg for HD/4K) to detect YouTube/social videos.".to_string()),
            };
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return MediaInfoResult {
            valid: false,
            title: None,
            uploader: None,
            host,
            duration_sec: None,
            formats: Vec::new(),
            error: Some(friendly_media_error(&stderr)),
        };
    }

    let json: serde_json::Value = match serde_json::from_slice(&output.stdout) {
        Ok(v) => v,
        Err(_) => {
            return MediaInfoResult {
                valid: false,
                title: None,
                uploader: None,
                host,
                duration_sec: None,
                formats: Vec::new(),
                error: Some("Can't read video details right now. Please try again.".to_string()),
            };
        }
    };

    let uploader = json
        .get("channel")
        .or_else(|| json.get("uploader"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let title = json.get("title").and_then(|v| v.as_str()).map(|s| {
        let base = s.trim();
        let combined = match &uploader {
            Some(ch) if !base.to_lowercase().contains(&ch.to_lowercase()) => {
                format!("{base} - {ch}")
            }
            _ => base.to_string(),
        };
        security::sanitize_filename(&combined)
    });
    let duration_sec = json.get("duration").and_then(|v| v.as_f64());

    let mut video_map: std::collections::HashMap<(u64, bool), (i64, MediaFormatOption)> =
        std::collections::HashMap::new();
    let mut audio_formats: Vec<(u64, MediaFormatOption)> = Vec::new();
    let mut best_audio_size: u64 = 0;

    if let Some(arr) = json.get("formats").and_then(|v| v.as_array()) {
        // First pass: estimate best audio stream size for merged video-only options.
        for f in arr {
            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            if vcodec == "none" && acodec != "none" {
                let sz = f
                    .get("filesize")
                    .and_then(|v| v.as_u64())
                    .or_else(|| f.get("filesize_approx").and_then(|v| v.as_u64()))
                    .or_else(|| {
                        let abr = f.get("abr").and_then(|v| v.as_f64())?;
                        let dur = duration_sec?;
                        Some(((abr * 1000.0 / 8.0) * dur).max(0.0) as u64)
                    })
                    .unwrap_or(0);
                if sz > best_audio_size {
                    best_audio_size = sz;
                }
            }
        }

        // Second pass: collect deduplicated video resolutions (uncapped: 8K/4K/2K/1080p/...) + audio.
        for f in arr {
            let raw_id = match f.get("format_id").and_then(|v| v.as_str()) {
                Some(s) => s.to_string(),
                None => continue,
            };
            let ext = f
                .get("ext")
                .and_then(|v| v.as_str())
                .unwrap_or("mp4")
                .to_string();
            let vcodec = f.get("vcodec").and_then(|v| v.as_str()).unwrap_or("none");
            let acodec = f.get("acodec").and_then(|v| v.as_str()).unwrap_or("none");
            let has_video = vcodec != "none";
            let has_audio = acodec != "none";
            if !has_video && !has_audio {
                continue; // skip storyboards / mhtml manifests
            }

            let height = f.get("height").and_then(|v| v.as_u64());
            let fps = f
                .get("fps")
                .and_then(|v| v.as_f64())
                .filter(|v| *v > 0.0)
                .map(|v| v.round() as u64);
            let raw_size = f
                .get("filesize")
                .and_then(|v| v.as_u64())
                .or_else(|| f.get("filesize_approx").and_then(|v| v.as_u64()))
                .or_else(|| {
                    let tbr = f.get("tbr").and_then(|v| v.as_f64())?;
                    let dur = duration_sec?;
                    Some(((tbr * 1000.0 / 8.0) * dur).max(0.0) as u64)
                });

            if has_video {
                if let Some(h) = height {
                    let is_high_fps = fps.map(|v| v >= 50).unwrap_or(false);
                    let fps_suffix = if is_high_fps {
                        format!(" {}fps", fps.unwrap_or(60))
                    } else {
                        String::new()
                    };
                    let label = if h >= 4320 {
                        format!("8K ({h}p{fps_suffix})")
                    } else if h >= 2160 {
                        format!("4K ({h}p{fps_suffix})")
                    } else if h >= 1440 {
                        format!("2K ({h}p{fps_suffix})")
                    } else {
                        format!("{h}p{fps_suffix}")
                    };
                    let total_est = if has_audio {
                        raw_size
                    } else {
                        raw_size.map(|sz| sz.saturating_add(best_audio_size))
                    };
                    let merge_format_id = if has_audio {
                        raw_id
                    } else {
                        format!("{raw_id}+bestaudio[ext=m4a]/{raw_id}+bestaudio/bestvideo[height<={h}]+bestaudio/best")
                    };
                    let score = (if ext == "mp4" { 100 } else { 0 })
                        + (if has_audio { 25 } else { 0 })
                        + (if total_est.is_some() { 10 } else { 0 })
                        + fps.unwrap_or(0) as i64;

                    let key = (h, is_high_fps);
                    let should_replace = match video_map.get(&key) {
                        Some((prev_score, _)) => score > *prev_score,
                        None => true,
                    };
                    if should_replace {
                        video_map.insert(
                            key,
                            (
                                score,
                                MediaFormatOption {
                                    format_id: merge_format_id,
                                    ext: "mp4".to_string(),
                                    label,
                                    height: Some(h),
                                    fps,
                                    filesize: total_est,
                                    has_video: true,
                                    has_audio: true,
                                },
                            ),
                        );
                    }
                }
            } else {
                let abr = f.get("abr").and_then(|v| v.as_f64()).unwrap_or(0.0).round() as u64;
                let label = if abr > 0 {
                    format!("Audio · {} · {} kbps", ext.to_uppercase(), abr)
                } else {
                    format!("Audio only ({})", ext.to_uppercase())
                };
                audio_formats.push((
                    abr,
                    MediaFormatOption {
                        format_id: raw_id,
                        ext: if ext == "webm" { "mp3".to_string() } else { ext },
                        label,
                        height: None,
                        fps: None,
                        filesize: raw_size,
                        has_video: false,
                        has_audio: true,
                    },
                ));
            }
        }
    }

    let mut formats: Vec<MediaFormatOption> = video_map.into_values().map(|(_, opt)| opt).collect();
    formats.sort_by(|a, b| {
        b.height
            .unwrap_or(0)
            .cmp(&a.height.unwrap_or(0))
            .then_with(|| b.fps.unwrap_or(0).cmp(&a.fps.unwrap_or(0)))
            .then_with(|| b.filesize.unwrap_or(0).cmp(&a.filesize.unwrap_or(0)))
    });
    // Keep all standard & ultra-HD resolutions (8K/4K/2K/1080p/720p/480p/360p/240p/144p + 60fps).
    formats.truncate(32);

    audio_formats.sort_by(|a, b| b.0.cmp(&a.0));
    audio_formats.truncate(6);
    for (_, a) in audio_formats {
        formats.push(a);
    }

    MediaInfoResult {
        valid: true,
        title,
        uploader,
        host,
        duration_sec,
        formats,
        error: None,
    }
}

/// Parses a structured progress line emitted by `--progress-template`.
/// Format: `ZENTRA|<downloaded>|<total>|<total_estimate>|<speed>`
pub fn parse_ytdlp_progress_line(line: &str) -> Option<(u64, Option<u64>, u64)> {
    let rest = line.trim().strip_prefix("ZENTRA|")?;
    let parts: Vec<&str> = rest.split('|').collect();
    if parts.len() < 4 {
        return None;
    }

    let downloaded = parse_num_u64(parts[0]).unwrap_or(0);
    let total = parse_num_u64(parts[1]).or_else(|| parse_num_u64(parts[2]));
    let speed = parse_num_u64(parts[3]).unwrap_or(0);
    Some((downloaded, total, speed))
}

fn parse_num_u64(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" {
        return None;
    }
    trimmed.parse::<f64>().ok().map(|v| v.max(0.0).round() as u64)
}

/// Runs a safe `yt-dlp` download and streams real progress updates to the UI.
/// Supports true Pause (stops process tree immediately, keeps `.part`, NEVER auto-resumes),
/// Resume (`--continue` from `.part`), and Cancel.
pub async fn run_ytdlp_download(
    app: &AppHandle,
    db: &Arc<Database>,
    registry: &Arc<MediaRegistry>,
    record: &DownloadRecord,
    format_id: Option<&str>,
) -> Result<(), (String, String)> {
    let parsed = security::validate_http_url(&record.url)
        .map_err(|e| ("INVALID_URL".to_string(), e.to_string()))?;

    let final_path = PathBuf::from(&record.destination);
    if let Some(parent) = final_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| ("IO_ERROR".to_string(), format!("Cannot create folder: {e}")))?;
    }

    let (token, mut rx) = registry.register(&record.id).await;
    let _ = db.update_status(&record.id, "downloading", None, None);
    emit_updated(app, db, &record.id);

    let ffmpeg_bin = resolve_tool_bin("ffmpeg");
    let has_ffmpeg = tool_is_available("ffmpeg", "-version").is_some();

    let mut cmd = Command::new(resolve_tool_bin("yt-dlp"));
    cmd.arg("--no-playlist")
        .arg("--continue")
        .arg("--newline")
        .arg("--no-warnings")
        .arg("--no-mtime")
        .arg("--socket-timeout")
        .arg("20")
        .arg("--retries")
        .arg("2")
        .arg("--fragment-retries")
        .arg("2")
        .arg("--progress-template")
        .arg("download:ZENTRA|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s")
        .arg("-o")
        .arg(&final_path);

    if has_ffmpeg {
        if let Some(dir) = ffmpeg_bin.parent().filter(|p| !p.as_os_str().is_empty()) {
            cmd.arg("--ffmpeg-location").arg(dir);
        }
        cmd.arg("--embed-metadata");
    }

    if record.category.eq_ignore_ascii_case("music") {
        if has_ffmpeg {
            cmd.args(["-x", "--audio-format", "mp3", "--audio-quality", "0"]);
        }
        let fmt = format_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("bestaudio/best");
        cmd.arg("-f").arg(fmt);
    } else {
        if has_ffmpeg {
            cmd.args(["--merge-output-format", "mp4"]);
            // Always prefer highest resolution & FPS first, and break codec ties
            // in favor of H.264/AAC so built-in Windows Media Player plays it cleanly.
            cmd.args(["-S", "res,fps,vcodec:h264,acodec:aac"]);
            if let Some(fmt) = format_id.filter(|s| !s.trim().is_empty()) {
                cmd.arg("-f").arg(fmt);
            } else {
                cmd.args(["-f", "bestvideo+bestaudio/best"]);
            }
        } else {
            // Single-stream fallback when ffmpeg isn't installed on this PC.
            cmd.args(["-f", "best[ext=mp4]/best"]);
        }
    }

    cmd.arg("--")
        .arg(parsed.as_str())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(_) => {
            registry.remove(&record.id, token).await;
            return Err((
                "MEDIA_MISSING".to_string(),
                "yt-dlp isn't installed on this PC. Install yt-dlp (and ffmpeg for HD/4K) to download YouTube and social videos.".to_string(),
            ));
        }
    };

    let stderr_handle = child.stderr.take().map(|stderr| {
        tokio::spawn(async move {
            let mut lines = BufReader::new(stderr).lines();
            let mut buf = String::new();
            while let Ok(Some(line)) = lines.next_line().await {
                if buf.len() < 4000 {
                    buf.push_str(&line);
                    buf.push('\n');
                }
            }
            buf
        })
    });

    let mut stopped_signal: Option<MediaSignal> = None;

    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        loop {
            tokio::select! {
                changed = rx.changed() => {
                    if changed.is_ok() {
                        let sig = *rx.borrow();
                        if sig != MediaSignal::Run {
                            stopped_signal = Some(sig);
                            kill_process_tree(&mut child).await;
                            break;
                        }
                    } else {
                        break;
                    }
                }
                line_res = lines.next_line() => {
                    match line_res {
                        Ok(Some(line)) => {
                            if *rx.borrow() != MediaSignal::Run {
                                stopped_signal = Some(*rx.borrow());
                                kill_process_tree(&mut child).await;
                                break;
                            }
                            if let Some((downloaded, total, speed)) = parse_ytdlp_progress_line(&line) {
                                let _ = db.update_progress(&record.id, downloaded, total, "downloading");
                                let _ = app.emit(
                                    "download-progress",
                                    ProgressPayload {
                                        id: record.id.clone(),
                                        downloaded_bytes: downloaded,
                                        total_bytes: total,
                                        speed_bytes_per_sec: speed,
                                        status: "downloading".to_string(),
                                    },
                                );
                            }
                        }
                        Ok(None) | Err(_) => break,
                    }
                }
            }
        }
    }

    if let Some(sig) = stopped_signal.or_else(|| {
        let current = *rx.borrow();
        if current != MediaSignal::Run {
            Some(current)
        } else {
            None
        }
    }) {
        registry.remove(&record.id, token).await;
        match sig {
            MediaSignal::Pause => {
                let _ = db.update_status(&record.id, "paused", None, None);
                db.log_event(Some(&record.id), "paused", "Paused by user.");
            }
            MediaSignal::Cancel => {
                let _ = db.update_status(&record.id, "cancelled", None, None);
                db.log_event(Some(&record.id), "cancelled", "Cancelled by user.");
            }
            MediaSignal::Run => {}
        }
        emit_updated(app, db, &record.id);
        return Ok(());
    }

    let status = tokio::select! {
        changed = rx.changed() => {
            if changed.is_ok() && *rx.borrow() != MediaSignal::Run {
                let sig = *rx.borrow();
                kill_process_tree(&mut child).await;
                registry.remove(&record.id, token).await;
                if sig == MediaSignal::Pause {
                    let _ = db.update_status(&record.id, "paused", None, None);
                    db.log_event(Some(&record.id), "paused", "Paused by user.");
                } else {
                    let _ = db.update_status(&record.id, "cancelled", None, None);
                }
                emit_updated(app, db, &record.id);
                return Ok(());
            }
            child
                .wait()
                .await
                .map_err(|_| ("MEDIA_FAILED".to_string(), "Can't download this link right now.".to_string()))?
        }
        wait_res = child.wait() => {
            wait_res
                .map_err(|_| ("MEDIA_FAILED".to_string(), "Can't download this link right now.".to_string()))?
        }
    };

    registry.remove(&record.id, token).await;

    let stderr_text = match stderr_handle {
        Some(h) => h.await.unwrap_or_default(),
        None => String::new(),
    };

    if !status.success() {
        if let Some(snippet) = clean_error_snippet(&stderr_text) {
            db.log_event(Some(&record.id), "media_stderr", &snippet);
        }
        return Err(classify_media_error(&stderr_text));
    }

    let final_size = tokio::fs::metadata(&final_path)
        .await
        .map(|m| m.len())
        .unwrap_or(record.downloaded_bytes);
    let _ = db.update_progress(&record.id, final_size, Some(final_size), "completed");
    db.log_event(Some(&record.id), "completed", "Media download finished via yt-dlp.");
    emit_updated(app, db, &record.id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_progress_template_lines() {
        let parsed = parse_ytdlp_progress_line("ZENTRA|1048576|4194304|NA|524288.5").unwrap();
        assert_eq!(parsed, (1048576, Some(4194304), 524289));

        let est = parse_ytdlp_progress_line("ZENTRA|2000|NA|8000|1000").unwrap();
        assert_eq!(est, (2000, Some(8000), 1000));

        assert!(parse_ytdlp_progress_line("[download] 12.3%").is_none());
    }
}
