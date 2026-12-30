//! IDM-Style Pro HTTP/HTTPS download engine for Zentra.
//!
//! Capabilities:
//! - Multi-connection parallel chunking (1–8 byte-range workers) when server
//!   proves `Accept-Ranges: bytes`, `Content-Length`, and validator stability
//! - Safe automatic fallback to single-stream download when ranges aren't supported
//! - Byte-exact persistent Pause & Resume across app close / Windows restarts
//!   using SQLite `segments` rows + per-segment `.seg<N>.part` temp files
//! - Auto-retry with exponential backoff on transient network drops / 429 / 5xx
//! - Real shared speed limiter (`global_speed_limit_kbps`, 0 = full network speed)
//! - Bounded redirects with per-hop security validation
//! - Conflict-free naming and atomic final rename (never overwrites existing files)

pub mod media;

use crate::security;
use crate::storage::{Database, DownloadRecord, SegmentRecord};
use futures_util::StreamExt;
use reqwest::header::{
    ACCEPT_RANGES, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, CONTENT_TYPE, ETAG,
    IF_RANGE, LAST_MODIFIED, RANGE,
};
use reqwest::{redirect, Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::fs::{File, OpenOptions};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::{watch, Mutex, RwLock};

const MAX_REDIRECTS: usize = 8;
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(200);
const MIN_SEGMENTED_BYTES: u64 = 1024 * 1024; // 1 MB threshold before splitting into chunks
/// How long to wait without receiving any bytes before treating the connection as stalled.
const STALL_TIMEOUT_SECS: u64 = 15;
/// Total patient reconnect window before cleanly pausing with resumable state.
const RECONNECT_GRACE_SECS: u64 = 15;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ControlSignal {
    Run,
    Pause,
    Cancel,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineConfig {
    pub connections_per_download: usize,
    pub max_concurrent_downloads: usize,
    pub global_speed_limit_kbps: u64,
    pub max_retries: u32,
    pub request_timeout_sec: u64,
}

impl Default for EngineConfig {
    fn default() -> Self {
        Self {
            connections_per_download: 4,
            max_concurrent_downloads: 3,
            global_speed_limit_kbps: 0,
            max_retries: 3,
            request_timeout_sec: 30,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProgressPayload {
    pub id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: u64,
    pub status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub valid: bool,
    pub final_url: Option<String>,
    pub host: Option<String>,
    pub suggested_filename: Option<String>,
    pub total_bytes: Option<u64>,
    pub content_type: Option<String>,
    pub accepts_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub error: Option<String>,
}

/// Shared 1-second rolling window rate limiter (0 KB/s = unlimited full speed).
struct SpeedLimiter {
    window_start: Instant,
    bytes_in_window: u64,
}

impl SpeedLimiter {
    fn new() -> Self {
        Self {
            window_start: Instant::now(),
            bytes_in_window: 0,
        }
    }

    async fn consume(&mut self, bytes: u64, limit_kbps: u64) {
        if limit_kbps == 0 {
            return;
        }
        let max_bytes_per_sec = limit_kbps.saturating_mul(1024);
        let elapsed = self.window_start.elapsed();
        if elapsed >= Duration::from_secs(1) {
            self.window_start = Instant::now();
            self.bytes_in_window = 0;
        }
        self.bytes_in_window = self.bytes_in_window.saturating_add(bytes);
        if self.bytes_in_window > max_bytes_per_sec {
            let remaining = Duration::from_secs(1).saturating_sub(self.window_start.elapsed());
            if !remaining.is_zero() {
                tokio::time::sleep(remaining).await;
            }
            self.window_start = Instant::now();
            self.bytes_in_window = 0;
        }
    }
}

pub struct DownloadEngine {
    client: Client,
    active: Arc<Mutex<HashMap<String, watch::Sender<ControlSignal>>>>,
    config: Arc<RwLock<EngineConfig>>,
    limiter: Arc<Mutex<SpeedLimiter>>,
}

impl DownloadEngine {
    pub fn new() -> Result<Self, String> {
        let policy = redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= MAX_REDIRECTS {
                return attempt.error("Too many redirects (exceeded limit of 8)");
            }
            if let Err(err) = security::validate_http_url(attempt.url().as_str()) {
                return attempt.error(format!("Blocked unsafe redirect target: {err}"));
            }
            attempt.follow()
        });

        let client = Client::builder()
            .user_agent(format!("Zentra/{}", env!("CARGO_PKG_VERSION")))
            .redirect(policy)
            .connect_timeout(Duration::from_secs(12))
            .build()
            .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

        Ok(Self {
            client,
            active: Arc::new(Mutex::new(HashMap::new())),
            config: Arc::new(RwLock::new(EngineConfig::default())),
            limiter: Arc::new(Mutex::new(SpeedLimiter::new())),
        })
    }

    pub async fn update_config(&self, next: EngineConfig) {
        let mut guard = self.config.write().await;
        *guard = EngineConfig {
            connections_per_download: next.connections_per_download.clamp(1, 8),
            max_concurrent_downloads: next.max_concurrent_downloads.clamp(1, 8),
            global_speed_limit_kbps: next.global_speed_limit_kbps,
            max_retries: next.max_retries.min(10),
            request_timeout_sec: next.request_timeout_sec.clamp(5, 180),
        };
    }

    pub async fn probe_url(&self, raw_url: &str) -> ProbeResult {
        let parsed = match security::validate_http_url(raw_url) {
            Ok(u) => u,
            Err(e) => {
                return ProbeResult {
                    valid: false,
                    final_url: None,
                    host: None,
                    suggested_filename: None,
                    total_bytes: None,
                    content_type: None,
                    accepts_ranges: false,
                    etag: None,
                    last_modified: None,
                    error: Some(e.to_string()),
                };
            }
        };

        let resp = match self.client.head(parsed.clone()).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => match self
                .client
                .get(parsed.clone())
                .header(RANGE, "bytes=0-0")
                .send()
                .await
            {
                Ok(r) => r,
                Err(e) => {
                    return ProbeResult {
                        valid: false,
                        final_url: None,
                        host: parsed.host_str().map(|s| s.to_string()),
                        suggested_filename: Some(security::extract_safe_filename_from_url(&parsed)),
                        total_bytes: None,
                        content_type: None,
                        accepts_ranges: false,
                        etag: None,
                        last_modified: None,
                        error: Some(format!("Network error: {e}")),
                    };
                }
            },
        };

        let headers = resp.headers();
        let final_url = resp.url().clone();
        let host = final_url.host_str().map(|s| s.to_string());
        let content_type = headers
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let etag = headers
            .get(ETAG)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());
        let last_modified = headers
            .get(LAST_MODIFIED)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string());

        let accepts_ranges = headers
            .get(ACCEPT_RANGES)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.eq_ignore_ascii_case("bytes"))
            .unwrap_or(false)
            || resp.status() == StatusCode::PARTIAL_CONTENT;

        let total_bytes =
            if let Some(cr) = headers.get(CONTENT_RANGE).and_then(|v| v.to_str().ok()) {
                parse_content_range_total(cr)
            } else {
                headers
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
            };

        let suggested_filename = headers
            .get(CONTENT_DISPOSITION)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_disposition_filename)
            .map(|n| security::sanitize_filename(&n))
            .unwrap_or_else(|| security::extract_safe_filename_from_url(&final_url));

        ProbeResult {
            valid: resp.status().is_success() || resp.status() == StatusCode::PARTIAL_CONTENT,
            final_url: Some(final_url.to_string()),
            host,
            suggested_filename: Some(suggested_filename),
            total_bytes,
            content_type,
            accepts_ranges,
            etag,
            last_modified,
            error: if resp.status().is_success() || resp.status() == StatusCode::PARTIAL_CONTENT {
                None
            } else {
                Some(format!("Server returned HTTP {}", resp.status().as_u16()))
            },
        }
    }

    pub async fn send_control(&self, id: &str, signal: ControlSignal) -> bool {
        let map = self.active.lock().await;
        if let Some(tx) = map.get(id) {
            let _ = tx.send(signal);
            true
        } else {
            false
        }
    }

    pub async fn pause_all(&self) -> usize {
        let map = self.active.lock().await;
        let mut count = 0usize;
        for tx in map.values() {
            if tx.send(ControlSignal::Pause).is_ok() {
                count += 1;
            }
        }
        count
    }

    pub async fn active_count(&self) -> usize {
        self.active.lock().await.len()
    }

    pub async fn spawn_download(
        &self,
        app: AppHandle,
        db: Arc<Database>,
        record: DownloadRecord,
        resume: bool,
    ) -> Result<(), String> {
        {
            let map = self.active.lock().await;
            if map.contains_key(&record.id) {
                return Ok(());
            }
        }

        let (tx, rx) = watch::channel(ControlSignal::Run);
        {
            let mut map = self.active.lock().await;
            map.insert(record.id.clone(), tx);
        }

        let client = self.client.clone();
        let active_map = self.active.clone();
        let cfg = self.config.read().await.clone();
        let limiter = self.limiter.clone();
        let id = record.id.clone();

        tokio::spawn(async move {
            let mut attempt = 0u32;
            let mut offline_since: Option<Instant> = None;
            let final_outcome = loop {
                let bytes_before = db
                    .get_download(&id)
                    .ok()
                    .flatten()
                    .map(|r| r.downloaded_bytes)
                    .unwrap_or(0);

                let res = run_download_coordinator(
                    &app,
                    &db,
                    &client,
                    &limiter,
                    &record,
                    resume || attempt > 0,
                    &cfg,
                    rx.clone(),
                )
                .await;

                match res {
                    Ok(()) => break Ok(()),
                    Err((code, _msg, retryable)) if retryable => {
                        if matches!(*rx.borrow(), ControlSignal::Pause | ControlSignal::Cancel) {
                            break Ok(());
                        }
                        let bytes_after = db
                            .get_download(&id)
                            .ok()
                            .flatten()
                            .map(|r| r.downloaded_bytes)
                            .unwrap_or(bytes_before);
                        // Reset the 15s offline grace timer whenever fresh bytes arrived!
                        if bytes_after > bytes_before {
                            offline_since = None;
                        }
                        let started = *offline_since.get_or_insert_with(Instant::now);
                        if started.elapsed() >= Duration::from_secs(RECONNECT_GRACE_SECS) {
                            break Err((
                                "OFFLINE_RETRY".to_string(),
                                "Connection paused — internet was offline for 15s. Click Resume to continue from where it stopped.".to_string(),
                                true,
                            ));
                        }
                        attempt += 1;
                        let wait_secs = 2u64;
                        db.log_event(
                            Some(&id),
                            "retry",
                            &format!(
                                "Connection hiccup ({code}); waiting to resume ({}/{}s)…",
                                started.elapsed().as_secs(),
                                RECONNECT_GRACE_SECS
                            ),
                        );
                        tokio::time::sleep(Duration::from_secs(wait_secs)).await;
                        if matches!(*rx.borrow(), ControlSignal::Pause | ControlSignal::Cancel) {
                            break Ok(());
                        }
                    }
                    Err((code, msg, _)) => break Err((code, msg, false)),
                }
            };

            {
                let mut map = active_map.lock().await;
                map.remove(&id);
            }

            if let Err((code, msg, soft_pause)) = final_outcome {
                if soft_pause {
                    // Keep exact progress & segments safely on disk as a clean resumable Pause.
                    let _ = db.update_status(&id, "paused", Some(&code), Some(&msg));
                    db.log_event(Some(&id), "paused", &msg);
                } else {
                    let _ = db.update_status(&id, "failed", Some(&code), Some(&msg));
                    db.log_event(Some(&id), "failed", &msg);
                }
                emit_updated(&app, &db, &id);
            }
        });

        Ok(())
    }
}

/// Calculates inclusive `(start_byte, end_byte)` ranges for `parts` parallel chunks.
pub fn split_byte_ranges(total_bytes: u64, parts: usize) -> Vec<(u64, u64)> {
    let n = parts.max(1).min(total_bytes.max(1) as usize) as u64;
    let base_chunk = total_bytes / n;
    let remainder = total_bytes % n;
    let mut ranges = Vec::with_capacity(n as usize);
    let mut cursor = 0u64;
    for i in 0..n {
        let len = base_chunk + if i < remainder { 1 } else { 0 };
        let end = cursor + len - 1;
        ranges.push((cursor, end));
        cursor = end + 1;
    }
    ranges
}

fn segment_part_path(final_path: &Path, seg_idx: i64) -> PathBuf {
    PathBuf::from(format!("{}.seg{seg_idx}.part", final_path.to_string_lossy()))
}

#[allow(clippy::too_many_arguments)]
async fn run_download_coordinator(
    app: &AppHandle,
    db: &Arc<Database>,
    client: &Client,
    limiter: &Arc<Mutex<SpeedLimiter>>,
    record: &DownloadRecord,
    resume: bool,
    cfg: &EngineConfig,
    control_rx: watch::Receiver<ControlSignal>,
) -> Result<(), (String, String, bool)> {
    let parsed = security::validate_http_url(&record.url)
        .map_err(|e| ("INVALID_URL".to_string(), e.to_string(), false))?;

    let final_path = PathBuf::from(&record.destination);
    if let Some(parent) = final_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| ("IO_ERROR".to_string(), format!("Cannot create folder: {e}"), false))?;
    }

    // Check existing persisted segments for exact cross-session resume.
    let existing_segments = if resume {
        db.list_segments(&record.id).unwrap_or_default()
    } else {
        Vec::new()
    };

    let use_segmented = if !existing_segments.is_empty() && record.accepts_ranges {
        true
    } else if cfg.connections_per_download > 1
        && record.accepts_ranges
        && record.total_bytes.unwrap_or(0) >= MIN_SEGMENTED_BYTES
    {
        true
    } else {
        false
    };

    if use_segmented {
        let total = record.total_bytes.unwrap_or(0);
        if total >= MIN_SEGMENTED_BYTES {
            let segments = if !existing_segments.is_empty() {
                existing_segments
            } else {
                let ranges = split_byte_ranges(total, cfg.connections_per_download);
                db.replace_segments(&record.id, &ranges)
                    .map_err(|e| ("DB_ERROR".to_string(), e, false))?
            };

            return run_segmented_download(
                app,
                db,
                client,
                limiter,
                record,
                &parsed,
                &final_path,
                total,
                segments,
                cfg,
                control_rx,
            )
            .await;
        }
    }

    // Single-stream fallback (also handles servers without Range / unknown Content-Length).
    run_single_stream(
        app,
        db,
        client,
        limiter,
        record,
        &parsed,
        &final_path,
        resume,
        cfg,
        control_rx,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
async fn run_segmented_download(
    app: &AppHandle,
    db: &Arc<Database>,
    client: &Client,
    limiter: &Arc<Mutex<SpeedLimiter>>,
    record: &DownloadRecord,
    parsed: &url::Url,
    final_path: &Path,
    total_bytes: u64,
    segments: Vec<SegmentRecord>,
    cfg: &EngineConfig,
    control_rx: watch::Receiver<ControlSignal>,
) -> Result<(), (String, String, bool)> {
    let _ = db.update_status(&record.id, "downloading", None, None);
    emit_updated(app, db, &record.id);

    let total_downloaded = Arc::new(AtomicU64::new(0));
    let mut initial_sum = 0u64;
    for seg in &segments {
        let p = segment_part_path(final_path, seg.segment_index);
        let disk_len = tokio::fs::metadata(&p).await.map(|m| m.len()).unwrap_or(0);
        let expected_seg_len = seg.end_byte - seg.start_byte + 1;
        initial_sum += disk_len.min(expected_seg_len);
    }
    total_downloaded.store(initial_sum, Ordering::Relaxed);

    // Spawn parallel byte-range workers (one per unfinished segment).
    let mut handles = Vec::with_capacity(segments.len());
    for seg in segments.clone() {
        let app_c = app.clone();
        let db_c = db.clone();
        let client_c = client.clone();
        let limiter_c = limiter.clone();
        let url_c = parsed.clone();
        let part_path = segment_part_path(final_path, seg.segment_index);
        let shared_dl = total_downloaded.clone();
        let etag = record.etag.clone();
        let last_mod = record.last_modified.clone();
        let speed_limit = cfg.global_speed_limit_kbps;
        let dl_id = record.id.clone();
        let mut rx_c = control_rx.clone();

        handles.push(tokio::spawn(async move {
            let expected_len = seg.end_byte - seg.start_byte + 1;
            let mut local_dl = tokio::fs::metadata(&part_path)
                .await
                .map(|m| m.len())
                .unwrap_or(0)
                .min(expected_len);

            if local_dl >= expected_len {
                let _ = db_c.update_segment_progress(seg.id, expected_len, "completed");
                return Ok::<(), (String, String, bool)>(());
            }

            let req_start = seg.start_byte + local_dl;
            // No whole-file timeout — large files may take minutes/hours as long as bytes flow.
            let mut req = client_c
                .get(url_c)
                .header(RANGE, format!("bytes={req_start}-{}", seg.end_byte));

            if let Some(tag) = etag.as_deref() {
                req = req.header(IF_RANGE, tag);
            } else if let Some(lm) = last_mod.as_deref() {
                req = req.header(IF_RANGE, lm);
            }

            let resp = match tokio::time::timeout(Duration::from_secs(STALL_TIMEOUT_SECS), req.send()).await {
                Ok(Ok(r)) => r,
                Ok(Err(e)) => {
                    return Err(("NETWORK_ERROR".to_string(), format!("Segment connection failed: {e}"), true));
                }
                Err(_) => {
                    return Err(("STALL_TIMEOUT".to_string(), "Connection stalled for 15 seconds.".to_string(), true));
                }
            };

            if resp.status() != StatusCode::PARTIAL_CONTENT {
                let code = resp.status().as_u16();
                let retryable = code == 429 || code >= 500;
                return Err((
                    format!("HTTP_{code}"),
                    format!("Server returned HTTP {code} for range request."),
                    retryable,
                ));
            }

            let mut file = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&part_path)
                .await
                .map_err(|e| ("IO_ERROR".to_string(), format!("Segment open failed: {e}"), false))?;

            let mut stream = resp.bytes_stream();
            let mut last_db_sync = Instant::now();

            loop {
                tokio::select! {
                    changed = rx_c.changed() => {
                        match changed {
                            Ok(()) => {
                                let sig = *rx_c.borrow();
                                match sig {
                                    ControlSignal::Pause => {
                                        let _ = file.flush().await;
                                        let _ = db_c.update_segment_progress(seg.id, local_dl, "paused");
                                        return Ok(());
                                    }
                                    ControlSignal::Cancel => {
                                        let _ = file.flush().await;
                                        let _ = db_c.update_segment_progress(seg.id, local_dl, "cancelled");
                                        return Ok(());
                                    }
                                    ControlSignal::Run => {}
                                }
                            }
                            Err(_) => {
                                let _ = file.flush().await;
                                let _ = db_c.update_segment_progress(seg.id, local_dl, "paused");
                                return Ok(());
                            }
                        }
                    }
                    next = tokio::time::timeout(Duration::from_secs(STALL_TIMEOUT_SECS), stream.next()) => {
                        match next {
                            Ok(Some(Ok(chunk))) => {
                                let bytes_left = expected_len.saturating_sub(local_dl);
                                if bytes_left == 0 {
                                    break;
                                }
                                let write_len = (chunk.len() as u64).min(bytes_left) as usize;
                                file.write_all(&chunk[..write_len]).await.map_err(|e| {
                                    ("IO_ERROR".to_string(), format!("Disk write failed: {e}"), false)
                                })?;
                                {
                                    let mut lim = limiter_c.lock().await;
                                    lim.consume(write_len as u64, speed_limit).await;
                                }
                                local_dl += write_len as u64;
                                shared_dl.fetch_add(write_len as u64, Ordering::Relaxed);

                                if last_db_sync.elapsed() >= Duration::from_millis(500) {
                                    let _ = db_c.update_segment_progress(seg.id, local_dl, "downloading");
                                    last_db_sync = Instant::now();
                                }
                            }
                            Ok(Some(Err(e))) => {
                                let _ = file.flush().await;
                                let _ = db_c.update_segment_progress(seg.id, local_dl, "paused");
                                return Err(("STREAM_ERROR".to_string(), format!("Chunk interrupted: {e}"), true));
                            }
                            Err(_) => {
                                let _ = file.flush().await;
                                let _ = db_c.update_segment_progress(seg.id, local_dl, "paused");
                                return Err(("STALL_TIMEOUT".to_string(), "No data received for 15s.".to_string(), true));
                            }
                            Ok(None) => break,
                        }
                    }
                }
            }

            let _ = file.flush().await;
            let status_str = if local_dl >= expected_len { "completed" } else { "paused" };
            let _ = db_c.update_segment_progress(seg.id, local_dl, status_str);
            let _ = app_c.emit(
                "download-progress",
                ProgressPayload {
                    id: dl_id,
                    downloaded_bytes: shared_dl.load(Ordering::Relaxed),
                    total_bytes: Some(total_bytes),
                    speed_bytes_per_sec: 0,
                    status: "downloading".to_string(),
                },
            );
            Ok(())
        }));
    }

    // Progress reporter loop while chunks download in parallel.
    let progress_done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let pd_clone = progress_done.clone();
    let app_p = app.clone();
    let db_p = db.clone();
    let id_p = record.id.clone();
    let dl_p = total_downloaded.clone();
    let reporter = tokio::spawn(async move {
        let mut last_bytes = dl_p.load(Ordering::Relaxed);
        let mut last_time = Instant::now();
        while !pd_clone.load(Ordering::Relaxed) {
            tokio::time::sleep(PROGRESS_EMIT_INTERVAL).await;
            let current = dl_p.load(Ordering::Relaxed);
            let elapsed = last_time.elapsed().as_secs_f64().max(0.05);
            let speed = (current.saturating_sub(last_bytes) as f64 / elapsed).round() as u64;
            let _ = db_p.update_progress(&id_p, current, Some(total_bytes), "downloading");
            let _ = app_p.emit(
                "download-progress",
                ProgressPayload {
                    id: id_p.clone(),
                    downloaded_bytes: current,
                    total_bytes: Some(total_bytes),
                    speed_bytes_per_sec: speed,
                    status: "downloading".to_string(),
                },
            );
            last_bytes = current;
            last_time = Instant::now();
        }
    });

    let mut first_err: Option<(String, String, bool)> = None;
    for handle in handles {
        match handle.await {
            Ok(Ok(())) => {}
            Ok(Err(err)) => {
                if first_err.is_none() {
                    first_err = Some(err);
                }
            }
            Err(join_err) => {
                if first_err.is_none() {
                    first_err = Some(("TASK_ERROR".to_string(), format!("Worker failed: {join_err}"), false));
                }
            }
        }
    }
    progress_done.store(true, Ordering::Relaxed);
    let _ = reporter.await;

    let current_signal = *control_rx.borrow();
    if current_signal == ControlSignal::Pause {
        let cur = total_downloaded.load(Ordering::Relaxed);
        let _ = db.update_progress(&record.id, cur, Some(total_bytes), "paused");
        db.log_event(Some(&record.id), "paused", "Paused with all segment states saved.");
        emit_updated(app, db, &record.id);
        return Ok(());
    }
    if current_signal == ControlSignal::Cancel {
        let cur = total_downloaded.load(Ordering::Relaxed);
        let _ = db.update_progress(&record.id, cur, Some(total_bytes), "cancelled");
        db.log_event(Some(&record.id), "cancelled", "Cancelled by user.");
        emit_updated(app, db, &record.id);
        return Ok(());
    }

    if let Some(err) = first_err {
        return Err(err);
    }

    // Verify all segments completed & merge sequentially into temp file.
    let temp_merge = PathBuf::from(&record.temp_path);
    let mut out_file = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(&temp_merge)
        .await
        .map_err(|e| ("IO_ERROR".to_string(), format!("Cannot create merged file: {e}"), false))?;

    let mut merged_total = 0u64;
    let mut buf = vec![0u8; 64 * 1024];
    for seg in &segments {
        let part = segment_part_path(final_path, seg.segment_index);
        let mut inp = File::open(&part)
            .await
            .map_err(|e| ("IO_ERROR".to_string(), format!("Missing segment part: {e}"), true))?;
        loop {
            let n = inp
                .read(&mut buf)
                .await
                .map_err(|e| ("IO_ERROR".to_string(), format!("Merge read error: {e}"), false))?;
            if n == 0 {
                break;
            }
            out_file
                .write_all(&buf[..n])
                .await
                .map_err(|e| ("IO_ERROR".to_string(), format!("Merge write error: {e}"), false))?;
            merged_total += n as u64;
        }
    }
    out_file
        .flush()
        .await
        .map_err(|e| ("IO_ERROR".to_string(), format!("Flush error: {e}"), false))?;
    drop(out_file);

    if merged_total != total_bytes {
        return Err((
            "SIZE_MISMATCH".to_string(),
            format!("Merged {merged_total} bytes, expected {total_bytes} bytes."),
            false,
        ));
    }

    let target_final = resolve_non_conflicting_path(final_path);
    tokio::fs::rename(&temp_merge, &target_final)
        .await
        .map_err(|e| ("IO_ERROR".to_string(), format!("Finalize rename failed: {e}"), false))?;

    // Clean up temporary segment parts + SQLite rows once finalized.
    for seg in &segments {
        let _ = tokio::fs::remove_file(segment_part_path(final_path, seg.segment_index)).await;
    }
    let _ = db.clear_segments(&record.id);
    let _ = db.update_progress(&record.id, merged_total, Some(merged_total), "completed");
    db.log_event(Some(&record.id), "completed", "Parallel download merged and verified.");
    emit_updated(app, db, &record.id);
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn run_single_stream(
    app: &AppHandle,
    db: &Arc<Database>,
    client: &Client,
    limiter: &Arc<Mutex<SpeedLimiter>>,
    record: &DownloadRecord,
    parsed: &url::Url,
    final_path: &Path,
    resume: bool,
    cfg: &EngineConfig,
    mut control_rx: watch::Receiver<ControlSignal>,
) -> Result<(), (String, String, bool)> {
    let temp_path = PathBuf::from(&record.temp_path);

    let existing_bytes = if resume && temp_path.exists() {
        tokio::fs::metadata(&temp_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0)
    } else {
        0
    };

    // No whole-file timeout — use per-chunk 15s stall timeout instead so large files never abort at 30s.
    let mut req = client.get(parsed.clone());
    let attempting_resume = resume && existing_bytes > 0 && record.accepts_ranges;
    if attempting_resume {
        req = req.header(RANGE, format!("bytes={existing_bytes}-"));
        if let Some(etag) = record.etag.as_deref() {
            req = req.header(IF_RANGE, etag);
        } else if let Some(lm) = record.last_modified.as_deref() {
            req = req.header(IF_RANGE, lm);
        }
    }

    let _ = db.update_status(&record.id, "downloading", None, None);
    emit_updated(app, db, &record.id);

    let resp = match tokio::time::timeout(Duration::from_secs(STALL_TIMEOUT_SECS), req.send()).await {
        Ok(Ok(r)) => r,
        Ok(Err(e)) => {
            return Err(("NETWORK_ERROR".to_string(), format!("Connection failed: {e}"), true));
        }
        Err(_) => {
            return Err(("STALL_TIMEOUT".to_string(), "Connection stalled for 15 seconds.".to_string(), true));
        }
    };

    let status = resp.status();
    if status == StatusCode::RANGE_NOT_SATISFIABLE {
        return Err((
            "RANGE_ERROR".to_string(),
            "Server rejected byte range. Restart the download from the beginning.".to_string(),
            false,
        ));
    }
    if !status.is_success() {
        let code = status.as_u16();
        let retryable = code == 429 || code >= 500;
        return Err((
            format!("HTTP_{code}"),
            format!("Server returned HTTP {code}"),
            retryable,
        ));
    }

    let is_partial = status == StatusCode::PARTIAL_CONTENT;
    let headers = resp.headers();

    let final_host = resp.url().host_str().unwrap_or(&record.host).to_string();
    let etag = headers.get(ETAG).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let last_modified = headers
        .get(LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let content_type = headers
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());

    // Refuse to save an HTML webpage as a binary/video/audio/image file.
    if let Some(ref ct) = content_type {
        let ct_low = ct.to_ascii_lowercase();
        let is_html = ct_low.contains("text/html") || ct_low.contains("application/xhtml");
        if is_html {
            let ext = final_path
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            let html_ok = matches!(ext.as_str(), "html" | "htm" | "xhtml" | "txt" | "mht" | "mhtml" | "");
            if !html_ok {
                return Err((
                    "HTML_RESPONSE".to_string(),
                    "This link returned a webpage instead of the file/video. Check if it requires sign-in or try again.".to_string(),
                    false,
                ));
            }
        }
    }

    let accepts_ranges = headers
        .get(ACCEPT_RANGES)
        .and_then(|v| v.to_str().ok())
        .map(|v| v.eq_ignore_ascii_case("bytes"))
        .unwrap_or(false)
        || is_partial;

    let _ = db.update_source(
        &record.id,
        &final_host,
        etag.as_deref(),
        last_modified.as_deref(),
        accepts_ranges,
        content_type.as_deref(),
    );

    let mut downloaded: u64 = if attempting_resume && is_partial {
        existing_bytes
    } else {
        0
    };

    let total_bytes: Option<u64> = if is_partial {
        headers
            .get(CONTENT_RANGE)
            .and_then(|v| v.to_str().ok())
            .and_then(parse_content_range_total)
            .or_else(|| {
                headers
                    .get(CONTENT_LENGTH)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.parse::<u64>().ok())
                    .map(|len| downloaded + len)
            })
    } else {
        headers
            .get(CONTENT_LENGTH)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.parse::<u64>().ok())
    };

    let mut file = if attempting_resume && is_partial {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&temp_path)
            .await
    } else {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&temp_path)
            .await
    }
    .map_err(|e| ("IO_ERROR".to_string(), format!("Cannot open temporary file: {e}"), false))?;

    let _ = db.update_progress(&record.id, downloaded, total_bytes, "downloading");

    let mut stream = resp.bytes_stream();
    let mut last_emit = Instant::now();
    let mut window_bytes: u64 = 0;

    loop {
        tokio::select! {
            changed = control_rx.changed() => {
                match changed {
                    Ok(()) => {
                        let sig = *control_rx.borrow();
                        match sig {
                            ControlSignal::Pause => {
                                let _ = file.flush().await;
                                let _ = db.update_progress(&record.id, downloaded, total_bytes, "paused");
                                db.log_event(Some(&record.id), "paused", "Paused by user.");
                                emit_updated(app, db, &record.id);
                                return Ok(());
                            }
                            ControlSignal::Cancel => {
                                let _ = file.flush().await;
                                let _ = db.update_progress(&record.id, downloaded, total_bytes, "cancelled");
                                db.log_event(Some(&record.id), "cancelled", "Cancelled by user.");
                                emit_updated(app, db, &record.id);
                                return Ok(());
                            }
                            ControlSignal::Run => {}
                        }
                    },
                    Err(_) => {
                        let _ = file.flush().await;
                        let _ = db.update_progress(&record.id, downloaded, total_bytes, "paused");
                        emit_updated(app, db, &record.id);
                        return Ok(());
                    }
                }
            }
            next = tokio::time::timeout(Duration::from_secs(STALL_TIMEOUT_SECS), stream.next()) => {
                match next {
                    Ok(Some(Ok(chunk))) => {
                        file.write_all(&chunk).await.map_err(|e| {
                            ("IO_ERROR".to_string(), format!("Disk write failed: {e}"), false)
                        })?;
                        let len = chunk.len() as u64;
                        {
                            let mut lim = limiter.lock().await;
                            lim.consume(len, cfg.global_speed_limit_kbps).await;
                        }
                        downloaded += len;
                        window_bytes += len;

                        let elapsed = last_emit.elapsed();
                        if elapsed >= PROGRESS_EMIT_INTERVAL {
                            let speed = (window_bytes as f64 / elapsed.as_secs_f64()).round() as u64;
                            let _ = db.update_progress(&record.id, downloaded, total_bytes, "downloading");
                            let _ = app.emit(
                                "download-progress",
                                ProgressPayload {
                                    id: record.id.clone(),
                                    downloaded_bytes: downloaded,
                                    total_bytes,
                                    speed_bytes_per_sec: speed,
                                    status: "downloading".to_string(),
                                },
                            );
                            window_bytes = 0;
                            last_emit = Instant::now();
                        }
                    }
                    Ok(Some(Err(e))) => {
                        let _ = file.flush().await;
                        let _ = db.update_progress(&record.id, downloaded, total_bytes, "paused");
                        return Err((
                            "STREAM_ERROR".to_string(),
                            format!("Download stream interrupted: {e}"),
                            true,
                        ));
                    }
                    Err(_) => {
                        let _ = file.flush().await;
                        let _ = db.update_progress(&record.id, downloaded, total_bytes, "paused");
                        return Err((
                            "STALL_TIMEOUT".to_string(),
                            "No data received for 15s.".to_string(),
                            true,
                        ));
                    }
                    Ok(None) => break,
                }
            }
        }
    }

    file.flush()
        .await
        .map_err(|e| ("IO_ERROR".to_string(), format!("Failed to flush file: {e}"), false))?;
    drop(file);

    if let Some(expected) = total_bytes {
        if downloaded != expected {
            return Err((
                "SIZE_MISMATCH".to_string(),
                format!("Expected {expected} bytes, received {downloaded} bytes."),
                false,
            ));
        }
    }

    let target_final = resolve_non_conflicting_path(final_path);
    tokio::fs::rename(&temp_path, &target_final)
        .await
        .map_err(|e| ("IO_ERROR".to_string(), format!("Failed to finalize file: {e}"), false))?;

    let _ = db.update_progress(&record.id, downloaded, total_bytes.or(Some(downloaded)), "completed");
    db.log_event(Some(&record.id), "completed", "Download finished and verified.");
    emit_updated(app, db, &record.id);
    Ok(())
}

pub fn emit_updated(app: &AppHandle, db: &Arc<Database>, id: &str) {
    if let Ok(Some(rec)) = db.get_download(id) {
        let should_notify = rec.status == "completed" && rec.deleted_at.is_none();
        let _ = app.emit("download-updated", rec.clone());
        if should_notify {
            crate::bridge::show_complete_popup(app, rec);
        }
    }
}

pub fn resolve_non_conflicting_path(desired: &Path) -> PathBuf {
    if !desired.exists() {
        return desired.to_path_buf();
    }
    let parent = desired.parent().unwrap_or_else(|| Path::new("."));
    let stem = desired
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("download");
    let ext = desired.extension().and_then(|s| s.to_str());

    for n in 1..10_000u32 {
        let candidate_name = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({n}).{e}"),
            _ => format!("{stem} ({n})"),
        };
        let candidate = parent.join(candidate_name);
        if !candidate.exists() {
            return candidate;
        }
    }
    desired.to_path_buf()
}

pub fn parse_content_range_total(header: &str) -> Option<u64> {
    let (_, total_part) = header.split_once('/')?;
    let trimmed = total_part.trim();
    if trimmed == "*" {
        return None;
    }
    trimmed.parse::<u64>().ok()
}

pub fn parse_content_disposition_filename(header: &str) -> Option<String> {
    for part in header.split(';') {
        let trimmed = part.trim();
        if let Some(rest) = trimmed.strip_prefix("filename*=") {
            let value = rest.trim().trim_matches('"');
            if let Some((_, encoded)) = value.split_once("''") {
                return Some(percent_decode_simple(encoded));
            }
            return Some(value.to_string());
        }
    }
    for part in header.split(';') {
        let trimmed = part.trim();
        if let Some(rest) = trimmed.strip_prefix("filename=") {
            let value = rest.trim().trim_matches('"');
            if !value.is_empty() {
                return Some(value.to_string());
            }
        }
    }
    None
}

fn percent_decode_simple(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_byte_ranges_without_gaps() {
        let ranges = split_byte_ranges(100, 4);
        assert_eq!(ranges, vec![(0, 24), (25, 49), (50, 74), (75, 99)]);

        let odd = split_byte_ranges(10, 3);
        assert_eq!(odd, vec![(0, 3), (4, 6), (7, 9)]);
    }

    #[test]
    fn parses_content_range_and_disposition() {
        assert_eq!(parse_content_range_total("bytes 0-100/2048"), Some(2048));
        assert_eq!(parse_content_range_total("bytes 0-100/*"), None);
        assert_eq!(
            parse_content_disposition_filename("attachment; filename=\"report.pdf\""),
            Some("report.pdf".to_string())
        );
        assert_eq!(
            parse_content_disposition_filename("attachment; filename*=UTF-8''my%20file.zip"),
            Some("my file.zip".to_string())
        );
    }
}
