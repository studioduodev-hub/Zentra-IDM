//! Local Native Messaging Host bridge for Chrome/Edge → Zentra desktop app.
//!
//! Architecture:
//! - When launched with a `chrome-extension://` or `moz-extension://` argument,
//!   `zentra.exe` runs in Native Messaging stdio mode (4-byte LE length prefix
//!   followed by UTF-8 JSON per Chrome Native Messaging specification).
//! - It authenticates with a per-user random token stored in the app data dir
//!   and forwards the validated request to the running desktop window over
//!   loopback `127.0.0.1:49321`.
//! - The running desktop window brings itself to focus and emits
//!   `bridge-download-request` to display the Download Confirmation Popup.

use crate::engine::media;
use crate::security;
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::path::PathBuf;
use tauri::{window::Color, AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use uuid::Uuid;

/// Opens or focuses the standalone borderless always-on-top `"popup"` window
/// without popping the giant main Zentra window over YouTube/browsers.
pub fn show_floating_popup(app: &AppHandle, payload: BridgeDownloadPopupPayload) {
    if let Ok(mut slot) = app.state::<crate::AppState>().pending_popup.lock() {
        *slot = Some(payload.clone());
    }

    if let Some(win) = app.get_webview_window("popup") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit_to("popup", "bridge-download-request", payload);
        return;
    }

    let built = WebviewWindowBuilder::new(
        app,
        "popup",
        WebviewUrl::App("index.html?window=popup".into()),
    )
    .title("Zentra — Download")
    .inner_size(560.0, 480.0)
    .min_inner_size(440.0, 320.0)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .center()
    .focused(true)
    .background_color(Color(246, 244, 239, 255))
    .build();

    if built.is_err() {
        // Safe fallback: if WebView creation fails, show main window as before.
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        let _ = app.emit("bridge-download-request", payload);
    }
}

/// Opens a sleek standalone top-center floating completion popup (`"done"` window)
/// without bringing the giant main Zentra window over the user's screen.
pub fn show_complete_popup(app: &AppHandle, record: crate::storage::DownloadRecord) {
    let state = app.state::<crate::AppState>();
    // Respect user's notification toggle if saved.
    if let Ok(Some(json)) = state.db.load_settings() {
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json) {
            if v.get("enableNotifications").and_then(|b| b.as_bool()) == Some(false)
                || v.get("notifyOnComplete").and_then(|b| b.as_bool()) == Some(false)
            {
                return;
            }
        }
    }

    // Deduplicate so each finished download triggers the popup exactly once.
    if let Ok(mut seen) = state.notified_done_ids.lock() {
        if !seen.insert(record.id.clone()) {
            return;
        }
    }

    let batch = if let Ok(mut list) = state.pending_done.lock() {
        list.retain(|x| x.id != record.id);
        list.insert(0, record);
        list.truncate(6);
        list.clone()
    } else {
        return;
    };

    if let Some(win) = app.get_webview_window("done") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        let _ = app.emit_to("done", "download-complete-popup", batch);
        return;
    }

    let _ = WebviewWindowBuilder::new(
        app,
        "done",
        WebviewUrl::App("index.html?window=done".into()),
    )
    .title("Zentra — Download Complete")
    .inner_size(620.0, 296.0)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .center()
    .focused(true)
    .background_color(Color(255, 255, 255, 255))
    .build();
}

pub const BRIDGE_ADDR: &str = "127.0.0.1:49321";
pub const HTTP_BRIDGE_ADDR: &str = "127.0.0.1:49322";
const MAX_MESSAGE_BYTES: usize = 1024 * 1024; // 1 MB safety cap

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeDownloadPopupPayload {
    pub url: String,
    pub host: String,
    pub filename: String,
    pub quality_label: String,
    pub format_id: String,
    pub ext: String,
    pub category: String,
    pub estimated_bytes: Option<u64>,
    pub source: String,
    pub is_media: bool,
}

#[derive(Debug, Deserialize)]
struct BridgeEnvelope {
    token: String,
    message: serde_json::Value,
}

#[derive(Debug, Serialize)]
struct BridgeReply {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    formats: Option<Vec<media::MediaFormatOption>>,
}

pub fn token_file_path() -> PathBuf {
    dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("zentra")
        .join("bridge.token")
}

pub fn ensure_bridge_token() -> Result<String, String> {
    let path = token_file_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create bridge token folder: {e}"))?;
    }
    let token = Uuid::new_v4().to_string();
    std::fs::write(&path, &token)
        .map_err(|e| format!("Could not write bridge token: {e}"))?;
    Ok(token)
}

/// Returns true when Chrome/Edge launched this executable as a Native Messaging host.
pub fn is_native_messaging_invocation() -> bool {
    std::env::args().any(|arg| {
        arg.starts_with("chrome-extension://") || arg.starts_with("moz-extension://")
    })
}

/// Encodes a JSON value using Chromium's 4-byte little-endian length prefix.
pub fn encode_native_message(json: &[u8]) -> Result<Vec<u8>, String> {
    if json.len() > MAX_MESSAGE_BYTES {
        return Err("Message exceeds 1 MB Native Messaging limit.".to_string());
    }
    let mut out = Vec::with_capacity(4 + json.len());
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json);
    Ok(out)
}

/// Decodes a Chromium length-prefixed frame from any reader.
pub fn read_native_message<R: Read>(reader: &mut R) -> Result<Vec<u8>, String> {
    let mut len_buf = [0u8; 4];
    reader
        .read_exact(&mut len_buf)
        .map_err(|e| format!("Failed reading length header: {e}"))?;
    let len = u32::from_le_bytes(len_buf) as usize;
    if len == 0 || len > MAX_MESSAGE_BYTES {
        return Err(format!("Invalid Native Messaging frame length: {len}"));
    }
    let mut body = vec![0u8; len];
    reader
        .read_exact(&mut body)
        .map_err(|e| format!("Failed reading message body: {e}"))?;
    Ok(body)
}

/// Runs when Chrome/Edge launches `zentra.exe` as a Native Messaging host.
pub fn run_native_host_stdio() -> i32 {
    let mut stdin = io::stdin();
    let mut stdout = io::stdout();

    let raw = match read_native_message(&mut stdin) {
        Ok(b) => b,
        Err(err) => {
            let reply = serde_json::to_vec(&BridgeReply {
                ok: false,
                error: Some(err),
                formats: None,
            })
            .unwrap_or_default();
            if let Ok(frame) = encode_native_message(&reply) {
                let _ = stdout.write_all(&frame);
                let _ = stdout.flush();
            }
            return 1;
        }
    };

    let msg: serde_json::Value = match serde_json::from_slice(&raw) {
        Ok(v) => v,
        Err(err) => {
            let reply = serde_json::to_vec(&BridgeReply {
                ok: false,
                error: Some(format!("Invalid JSON: {err}")),
                formats: None,
            })
            .unwrap_or_default();
            if let Ok(frame) = encode_native_message(&reply) {
                let _ = stdout.write_all(&frame);
                let _ = stdout.flush();
            }
            return 1;
        }
    };

    let token = std::fs::read_to_string(token_file_path())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();

    let reply_bytes = forward_to_desktop_app(&token, msg).unwrap_or_else(|err| {
        serde_json::to_vec(&BridgeReply {
            ok: false,
            error: Some(err),
            formats: None,
        })
        .unwrap_or_default()
    });

    if let Ok(frame) = encode_native_message(&reply_bytes) {
        let _ = stdout.write_all(&frame);
        let _ = stdout.flush();
    }
    0
}

fn forward_to_desktop_app(token: &str, message: serde_json::Value) -> Result<Vec<u8>, String> {
    use std::io::{BufRead, BufReader as StdBufReader};
    use std::net::TcpStream as StdTcpStream;
    use std::time::Duration;

    let mut stream = StdTcpStream::connect_timeout(
        &BRIDGE_ADDR
            .parse()
            .map_err(|e| format!("Invalid bridge address: {e}"))?,
        Duration::from_secs(2),
    )
    .map_err(|_| "Zentra desktop app is not running. Launch Zentra first.".to_string())?;

    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));

    let envelope = serde_json::json!({
        "token": token,
        "message": message,
    });
    let line = format!("{}\n", envelope);
    stream
        .write_all(line.as_bytes())
        .map_err(|e| format!("Failed sending to desktop app: {e}"))?;
    stream.flush().ok();

    let mut reader = StdBufReader::new(stream);
    let mut response = String::new();
    reader
        .read_line(&mut response)
        .map_err(|e| format!("Failed reading desktop response: {e}"))?;
    Ok(response.trim().as_bytes().to_vec())
}

/// Starts the loopback bridge listener inside the running Zentra desktop app.
pub fn spawn_bridge_server(app: AppHandle) {
    let token = match ensure_bridge_token() {
        Ok(t) => t,
        Err(_) => return,
    };

    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(BRIDGE_ADDR).await {
            Ok(l) => l,
            Err(_) => return,
        };

        loop {
            let (stream, _) = match listener.accept().await {
                Ok(pair) => pair,
                Err(_) => continue,
            };
            let app_clone = app.clone();
            let expected_token = token.clone();
            tauri::async_runtime::spawn(async move {
                let _ = handle_client(app_clone, expected_token, stream).await;
            });
        }
    });
}

async fn handle_client(
    app: AppHandle,
    expected_token: String,
    stream: TcpStream,
) -> Result<(), String> {
    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .await
        .map_err(|e| format!("Read error: {e}"))?;

    if line.len() > MAX_MESSAGE_BYTES {
        write_reply(&mut write_half, BridgeReply {
            ok: false,
            error: Some("Message too large.".to_string()),
            formats: None,
        })
        .await;
        return Ok(());
    }

    let env: BridgeEnvelope = match serde_json::from_str(&line) {
        Ok(e) => e,
        Err(err) => {
            write_reply(&mut write_half, BridgeReply {
                ok: false,
                error: Some(format!("Malformed envelope: {err}")),
                formats: None,
            })
            .await;
            return Ok(());
        }
    };

    if env.token != expected_token {
        write_reply(&mut write_half, BridgeReply {
            ok: false,
            error: Some("Unauthorized bridge client.".to_string()),
            formats: None,
        })
        .await;
        return Ok(());
    }

    let msg_type = env
        .message
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("");

    match msg_type {
        "PING" => {
            write_reply(&mut write_half, BridgeReply {
                ok: true,
                error: None,
                formats: None,
            })
            .await;
        }
        "FETCH_FORMATS" => {
            let raw_url = env
                .message
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let info = media::fetch_media_formats(raw_url).await;
            write_reply(&mut write_half, BridgeReply {
                ok: info.valid,
                error: info.error,
                formats: if info.valid { Some(info.formats) } else { None },
            })
            .await;
        }
        "ADD_DOWNLOAD" | "CONFIRM_MEDIA_DOWNLOAD" => {
            let raw_url = env
                .message
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let parsed = match security::validate_http_url(raw_url) {
                Ok(u) => u,
                Err(err) => {
                    write_reply(&mut write_half, BridgeReply {
                        ok: false,
                        error: Some(err.to_string()),
                        formats: None,
                    })
                    .await;
                    return Ok(());
                }
            };

            let host = parsed.host_str().unwrap_or("unknown").to_string();
            let raw_name = env
                .message
                .get("filename")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| security::extract_safe_filename_from_url(&parsed));
            let filename = security::sanitize_filename(&raw_name);
            let category = env
                .message
                .get("category")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| security::detect_category_from_filename(&filename).to_string());

            let popup_payload = BridgeDownloadPopupPayload {
                url: parsed.to_string(),
                host,
                filename,
                quality_label: env
                    .message
                    .get("qualityLabel")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Direct file")
                    .to_string(),
                format_id: env
                    .message
                    .get("formatId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                ext: env
                    .message
                    .get("ext")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                category,
                estimated_bytes: env.message.get("estimatedBytes").and_then(|v| v.as_u64()),
                source: env
                    .message
                    .get("source")
                    .and_then(|v| v.as_str())
                    .unwrap_or("browser-extension")
                    .to_string(),
                is_media: msg_type == "CONFIRM_MEDIA_DOWNLOAD",
            };

            // Show sleek standalone floating popup without lifting main Zentra window
            show_floating_popup(&app, popup_payload);

            write_reply(&mut write_half, BridgeReply {
                ok: true,
                error: None,
                formats: None,
            })
            .await;
        }
        other => {
            write_reply(&mut write_half, BridgeReply {
                ok: false,
                error: Some(format!("Unknown message type: {other}")),
                formats: None,
            })
            .await;
        }
    }

    Ok(())
}

/// Starts the loopback HTTP bridge on `127.0.0.1:49322` so the Chrome/Edge extension
/// talks directly to the installed `Zentra.exe` without requiring `START-ZENTRA.bat`
/// or manual Native Messaging registry setup.
pub fn spawn_http_bridge_server(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(HTTP_BRIDGE_ADDR).await {
            Ok(l) => l,
            Err(_) => return,
        };

        loop {
            let (stream, _) = match listener.accept().await {
                Ok(pair) => pair,
                Err(_) => continue,
            };
            let app_clone = app.clone();
            tauri::async_runtime::spawn(async move {
                let _ = handle_http_client(app_clone, stream).await;
            });
        }
    });
}

fn allowed_cors_origin(origin: &str) -> &str {
    if origin.starts_with("chrome-extension://")
        || origin.starts_with("moz-extension://")
        || origin.starts_with("http://localhost:")
        || origin.starts_with("http://127.0.0.1:")
    {
        origin
    } else {
        ""
    }
}

async fn write_http_response(
    stream: &mut TcpStream,
    status: &str,
    origin: &str,
    body: &str,
) {
    let cors = allowed_cors_origin(origin);
    let cors_hdr = if cors.is_empty() {
        String::new()
    } else {
        format!("Access-Control-Allow-Origin: {cors}\r\nVary: Origin\r\n")
    };
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\n{cors_hdr}Access-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(resp.as_bytes()).await;
    let _ = stream.flush().await;
}

async fn handle_http_client(app: AppHandle, mut stream: TcpStream) -> Result<(), String> {
    use tokio::io::AsyncReadExt;

    let mut buf = Vec::with_capacity(4096);
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        let n = stream
            .read(&mut chunk)
            .await
            .map_err(|e| format!("HTTP read error: {e}"))?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if buf.len() > MAX_MESSAGE_BYTES {
            return Err("HTTP request too large.".to_string());
        }
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
    };

    let header_text = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = header_text.split("\r\n");
    let request_line = lines.next().unwrap_or("");
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("/");

    let mut content_length: usize = 0;
    let mut origin = String::new();
    for h in lines {
        if let Some((k, v)) = h.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            if key == "content-length" {
                content_length = val.parse::<usize>().unwrap_or(0).min(MAX_MESSAGE_BYTES);
            } else if key == "origin" {
                origin = val.to_string();
            }
        }
    }

    if method == "OPTIONS" {
        write_http_response(&mut stream, "204 No Content", &origin, "").await;
        return Ok(());
    }

    let mut body_bytes = buf[header_end + 4..].to_vec();
    while body_bytes.len() < content_length {
        let n = stream
            .read(&mut chunk)
            .await
            .map_err(|e| format!("HTTP body read error: {e}"))?;
        if n == 0 {
            break;
        }
        body_bytes.extend_from_slice(&chunk[..n]);
    }
    if body_bytes.len() > content_length {
        body_bytes.truncate(content_length);
    }

    let parsed_target = url::Url::parse(&format!("http://{HTTP_BRIDGE_ADDR}{target}"))
        .unwrap_or_else(|_| url::Url::parse(&format!("http://{HTTP_BRIDGE_ADDR}/")).expect("valid base"));
    let path = parsed_target.path();

    match (method, path) {
        ("GET", "/api/platform") => {
            let tools = media::check_media_tools();
            let payload = serde_json::json!({
                "ok": true,
                "os": std::env::consts::OS,
                "arch": std::env::consts::ARCH,
                "appVersion": env!("CARGO_PKG_VERSION"),
                "defaultDownloadDir": crate::default_zentra_root().to_string_lossy().to_string(),
                "ytdlpAvailable": tools.ytdlp_available,
                "ffmpegAvailable": tools.ffmpeg_available,
                "mode": "desktop"
            });
            write_http_response(&mut stream, "200 OK", &origin, &payload.to_string()).await;
        }
        ("GET", "/api/disk") => {
            let disk = crate::get_disk_space_info(None);
            let body = serde_json::to_string(&disk).unwrap_or_else(|_| "null".to_string());
            write_http_response(&mut stream, "200 OK", &origin, &body).await;
        }
        ("GET", "/api/downloads") => {
            let state = app.state::<crate::AppState>();
            match state.db.list_downloads() {
                Ok(list) => {
                    let body = serde_json::to_string(&list).unwrap_or_else(|_| "[]".to_string());
                    write_http_response(&mut stream, "200 OK", &origin, &body).await;
                }
                Err(err) => {
                    let err_json = serde_json::json!({ "ok": false, "error": err });
                    write_http_response(&mut stream, "500 Internal Server Error", &origin, &err_json.to_string()).await;
                }
            }
        }
        ("POST", "/api/probe") => {
            let val: serde_json::Value = serde_json::from_slice(&body_bytes).unwrap_or_default();
            let raw_url = val.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let state = app.state::<crate::AppState>();
            let probe = state.engine.probe_url(raw_url).await;
            let body = serde_json::to_string(&probe).unwrap_or_else(|_| r#"{"valid":false}"#.to_string());
            write_http_response(&mut stream, "200 OK", &origin, &body).await;
        }
        ("POST", "/api/downloads") => {
            let val: serde_json::Value = match serde_json::from_slice(&body_bytes) {
                Ok(v) => v,
                Err(_) => {
                    write_http_response(&mut stream, "400 Bad Request", &origin, r#"{"ok":false,"error":"Invalid JSON"}"#).await;
                    return Ok(());
                }
            };
            let raw_url = val.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let parsed = match security::validate_http_url(&raw_url) {
                Ok(u) => u,
                Err(err) => {
                    let err_json = serde_json::json!({ "ok": false, "error": err.to_string() });
                    write_http_response(&mut stream, "400 Bad Request", &origin, &err_json.to_string()).await;
                    return Ok(());
                }
            };
            let filename = val
                .get("filename")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| security::extract_safe_filename_from_url(&parsed));
            let req = crate::StartDownloadRequest {
                url: parsed.to_string(),
                filename,
                folder: val.get("folder").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                category: val.get("category").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                start_paused: val.get("startPaused").and_then(|v| v.as_bool()).unwrap_or(false),
                smart_sort: Some(val.get("smartSort").and_then(|v| v.as_bool()).unwrap_or(true)),
                scheduled_at: val.get("scheduledAt").and_then(|v| v.as_str()).map(|s| s.to_string()),
                total_bytes: val.get("totalBytes").and_then(|v| v.as_u64()),
                accepts_ranges: val.get("acceptsRanges").and_then(|v| v.as_bool()).unwrap_or(false),
                etag: val.get("etag").and_then(|v| v.as_str()).map(|s| s.to_string()),
                last_modified: val.get("lastModified").and_then(|v| v.as_str()).map(|s| s.to_string()),
                content_type: val.get("contentType").and_then(|v| v.as_str()).map(|s| s.to_string()),
            };
            match crate::queue_direct_download_internal(&app, req).await {
                Ok(rec) => {
                    let body = serde_json::to_string(&rec).unwrap_or_else(|_| r#"{"ok":true}"#.to_string());
                    write_http_response(&mut stream, "200 OK", &origin, &body).await;
                }
                Err(err) => {
                    let err_json = serde_json::json!({ "ok": false, "error": err });
                    write_http_response(&mut stream, "400 Bad Request", &origin, &err_json.to_string()).await;
                }
            }
        }
        ("GET", "/api/stats") => {
            let state = app.state::<crate::AppState>();
            let items = state.db.list_downloads().unwrap_or_default();
            let mut completed = 0u64;
            let mut active = 0u64;
            let mut failed = 0u64;
            let mut total_bytes = 0u64;
            let mut by_category: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
            let mut by_host: std::collections::HashMap<String, u64> = std::collections::HashMap::new();
            for rec in &items {
                if rec.deleted_at.is_some() {
                    continue;
                }
                *by_category.entry(rec.category.clone()).or_insert(0) += 1;
                *by_host.entry(rec.host.clone()).or_insert(0) += 1;
                match rec.status.as_str() {
                    "completed" => {
                        completed += 1;
                        total_bytes = total_bytes.saturating_add(rec.total_bytes.unwrap_or(rec.downloaded_bytes));
                    }
                    "downloading" => active += 1,
                    "failed" => failed += 1,
                    _ => {}
                }
            }
            let payload = serde_json::json!({
                "totalDownloads": items.iter().filter(|r| r.deleted_at.is_none()).count(),
                "completed": completed,
                "active": active,
                "failed": failed,
                "totalBytesDownloaded": total_bytes,
                "byCategory": by_category,
                "byHost": by_host
            });
            write_http_response(&mut stream, "200 OK", &origin, &payload.to_string()).await;
        }
        ("GET", "/api/capture-config") => {
            let payload = serde_json::json!({
                "enabled": true,
                "interceptAll": true,
                "fileTypes": ""
            });
            write_http_response(&mut stream, "200 OK", &origin, &payload.to_string()).await;
        }
        ("GET", "/api/media/formats") => {
            let raw_url = parsed_target
                .query_pairs()
                .find(|(k, _)| k == "url")
                .map(|(_, v)| v.to_string())
                .unwrap_or_default();
            let info = media::fetch_media_formats(&raw_url).await;
            let body = serde_json::to_string(&info).unwrap_or_else(|_| r#"{"valid":false}"#.to_string());
            write_http_response(&mut stream, "200 OK", &origin, &body).await;
        }
        ("POST", "/api/bridge/request") => {
            let val: serde_json::Value = match serde_json::from_slice(&body_bytes) {
                Ok(v) => v,
                Err(_) => {
                    write_http_response(&mut stream, "400 Bad Request", &origin, r#"{"ok":false,"error":"Invalid JSON"}"#).await;
                    return Ok(());
                }
            };
            let raw_url = val.get("url").and_then(|v| v.as_str()).unwrap_or("");
            let parsed = match security::validate_http_url(raw_url) {
                Ok(u) => u,
                Err(err) => {
                    let err_json = serde_json::json!({ "ok": false, "error": err.to_string() });
                    write_http_response(&mut stream, "400 Bad Request", &origin, &err_json.to_string()).await;
                    return Ok(());
                }
            };
            let host = parsed.host_str().unwrap_or("unknown").to_string();
            let raw_name = val
                .get("filename")
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .unwrap_or_else(|| security::extract_safe_filename_from_url(&parsed));
            let filename = security::sanitize_filename(&raw_name);
            let category = val
                .get("category")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
                .unwrap_or_else(|| security::detect_category_from_filename(&filename).to_string());
            let is_media = val.get("isMedia").and_then(|v| v.as_bool()).unwrap_or(false)
                || val.get("type").and_then(|v| v.as_str()) == Some("CONFIRM_MEDIA_DOWNLOAD");

            let popup_payload = BridgeDownloadPopupPayload {
                url: parsed.to_string(),
                host,
                filename,
                quality_label: val
                    .get("qualityLabel")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Direct file")
                    .to_string(),
                format_id: val
                    .get("formatId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                ext: val
                    .get("ext")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                category,
                estimated_bytes: val.get("estimatedBytes").and_then(|v| v.as_u64()),
                source: val
                    .get("source")
                    .and_then(|v| v.as_str())
                    .unwrap_or("browser-extension")
                    .to_string(),
                is_media,
            };

            show_floating_popup(&app, popup_payload);
            write_http_response(&mut stream, "200 OK", &origin, r#"{"ok":true}"#).await;
        }
        ("POST", "/api/media/download") => {
            let val: serde_json::Value = match serde_json::from_slice(&body_bytes) {
                Ok(v) => v,
                Err(_) => {
                    write_http_response(&mut stream, "400 Bad Request", &origin, r#"{"ok":false,"error":"Invalid JSON"}"#).await;
                    return Ok(());
                }
            };
            let req = crate::StartMediaDownloadRequest {
                url: val.get("url").and_then(|v| v.as_str()).unwrap_or("").to_string(),
                filename: val
                    .get("filename")
                    .and_then(|v| v.as_str())
                    .unwrap_or("video.mp4")
                    .to_string(),
                folder: val
                    .get("folder")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string(),
                category: val
                    .get("category")
                    .and_then(|v| v.as_str())
                    .unwrap_or("videos")
                    .to_string(),
                smart_sort: Some(val.get("smartSort").and_then(|v| v.as_bool()).unwrap_or(true)),
                format_id: val
                    .get("formatId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty()),
            };
            match crate::queue_media_download_internal(&app, req).await {
                Ok(rec) => {
                    let body = serde_json::to_string(&rec).unwrap_or_else(|_| r#"{"ok":true}"#.to_string());
                    write_http_response(&mut stream, "200 OK", &origin, &body).await;
                }
                Err(err) => {
                    let err_json = serde_json::json!({ "ok": false, "error": err });
                    write_http_response(&mut stream, "400 Bad Request", &origin, &err_json.to_string()).await;
                }
            }
        }
        ("POST", p) if p.starts_with("/api/downloads/") && (p.ends_with("/pause") || p.ends_with("/resume")) => {
            let state = app.state::<crate::AppState>();
            let trimmed = p.trim_start_matches("/api/downloads/");
            if let Some(id) = trimmed.strip_suffix("/pause") {
                let sent_http = state.engine.send_control(id, crate::engine::ControlSignal::Pause).await;
                let sent_media = state.media_registry.send(id, media::MediaSignal::Pause).await;
                if !sent_http && !sent_media {
                    let _ = state.db.update_status(id, "paused", None, None);
                    crate::engine::emit_updated(&app, &state.db, id);
                }
                write_http_response(&mut stream, "200 OK", &origin, r#"{"ok":true}"#).await;
            } else if let Some(id) = trimmed.strip_suffix("/resume") {
                match state.db.get_download(id) {
                    Ok(Some(rec)) => {
                        if rec.status != "completed" {
                            if media::is_media_page_url(&rec.url) {
                                let _ = state.db.update_status(&rec.id, "queued", None, None);
                                crate::engine::emit_updated(&app, &state.db, &rec.id);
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
                                        crate::engine::emit_updated(&app_clone, &db, &rec_clone.id);
                                    }
                                });
                            } else {
                                let _ = state.engine.spawn_download(app.clone(), state.db.clone(), rec, true).await;
                            }
                        }
                        write_http_response(&mut stream, "200 OK", &origin, r#"{"ok":true}"#).await;
                    }
                    _ => {
                        write_http_response(&mut stream, "404 Not Found", &origin, r#"{"ok":false,"error":"Not found"}"#).await;
                    }
                }
            }
        }
        _ => {
            write_http_response(&mut stream, "404 Not Found", &origin, r#"{"ok":false,"error":"Not found"}"#).await;
        }
    }
    Ok(())
}

async fn write_reply(stream: &mut tokio::net::tcp::OwnedWriteHalf, reply: BridgeReply) {
    if let Ok(mut json) = serde_json::to_vec(&reply) {
        json.push(b'\n');
        let _ = stream.write_all(&json).await;
        let _ = stream.flush().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn encodes_and_decodes_native_message_frame() {
        let payload = br#"{"type":"PING"}"#;
        let encoded = encode_native_message(payload).unwrap();
        assert_eq!(encoded.len(), 4 + payload.len());
        let mut cursor = Cursor::new(encoded);
        let decoded = read_native_message(&mut cursor).unwrap();
        assert_eq!(decoded.as_slice(), payload);
    }
}
