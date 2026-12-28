//! Security helpers for Zentra (PRD Section 8).
//!
//! Enforces strict HTTP/HTTPS URL validation, cross-platform filename
//! sanitization, and path-traversal prevention before any network or disk I/O.

use std::fmt;
use std::path::{Component, Path, PathBuf};
use url::{Host, Url};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ValidationError {
    EmptyUrl,
    InvalidUrl(String),
    UnsupportedScheme(String),
    MissingHost,
    EmbeddedCredentialsNotAllowed,
    LoopbackBlocked,
}

impl fmt::Display for ValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            ValidationError::EmptyUrl => write!(f, "URL cannot be empty."),
            ValidationError::InvalidUrl(e) => write!(f, "Invalid URL: {e}"),
            ValidationError::UnsupportedScheme(s) => {
                write!(f, "Unsupported URL scheme '{s}'. Only http and https are allowed.")
            }
            ValidationError::MissingHost => write!(f, "URL must include a valid host."),
            ValidationError::EmbeddedCredentialsNotAllowed => {
                write!(f, "URLs with embedded username/password are not allowed by default.")
            }
            ValidationError::LoopbackBlocked => {
                write!(f, "Loopback/localhost URLs are blocked by default policy.")
            }
        }
    }
}

/// Validates that a user-provided URL is a safe HTTP or HTTPS URL.
pub fn validate_http_url(raw: &str) -> Result<Url, ValidationError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(ValidationError::EmptyUrl);
    }

    let parsed = Url::parse(trimmed).map_err(|e| ValidationError::InvalidUrl(e.to_string()))?;

    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(ValidationError::UnsupportedScheme(other.to_string())),
    }

    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(ValidationError::EmbeddedCredentialsNotAllowed);
    }

    let host = parsed.host().ok_or(ValidationError::MissingHost)?;
    match host {
        Host::Domain(domain) if domain.eq_ignore_ascii_case("localhost") => {
            return Err(ValidationError::LoopbackBlocked);
        }
        Host::Ipv4(ip) if ip.is_loopback() => {
            return Err(ValidationError::LoopbackBlocked);
        }
        Host::Ipv6(ip) if ip.is_loopback() => {
            return Err(ValidationError::LoopbackBlocked);
        }
        _ => {}
    }

    Ok(parsed)
}

/// Produces a safe cross-platform filename stripped of path traversal and reserved chars.
pub fn sanitize_filename(input: &str) -> String {
    let base = input
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim();

    let mut cleaned = String::with_capacity(base.len());
    for ch in base.chars() {
        let forbidden = matches!(
            ch,
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'
        ) || ch.is_control();
        if forbidden {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        return "download.bin".to_string();
    }

    // Avoid Windows reserved device names on all platforms for portability.
    let upper = trimmed
        .split('.')
        .next()
        .unwrap_or(trimmed)
        .to_ascii_uppercase();
    let is_reserved = matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );

    let safe = if is_reserved {
        format!("_{trimmed}")
    } else {
        trimmed.to_string()
    };

    // Cap length safely across Windows/macOS/Linux filesystems.
    if safe.chars().count() > 200 {
        safe.chars().take(200).collect()
    } else {
        safe
    }
}

/// Extracts a safe fallback filename from a validated URL path.
pub fn extract_safe_filename_from_url(url: &Url) -> String {
    let segment = url
        .path_segments()
        .and_then(|mut s| s.next_back())
        .filter(|s| !s.is_empty())
        .unwrap_or("download.bin");
    sanitize_filename(segment)
}

/// Returns the exact smart subfolder name inside `Downloads/Zentra/`
/// using a strict allowlist (prevents any path traversal).
pub fn smart_category_folder(category: &str) -> &'static str {
    match category.trim().to_ascii_lowercase().as_str() {
        "applications" | "programs" | "apks" => "Applications",
        "videos" => "Videos",
        "pictures" | "images" => "Pictures",
        "music" => "Music",
        "documents" => "Documents",
        "games" => "Games",
        _ => "Others",
    }
}

/// Auto-detects the smart Zentra subfolder category from a filename extension.
pub fn detect_category_from_filename(filename: &str) -> &'static str {
    let ext = filename
        .rsplit('.')
        .next()
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "exe" | "msi" | "dmg" | "pkg" | "appimage" | "deb" | "rpm" | "apk" | "apks" | "xapk"
        | "ipa" => "applications",
        "mp4" | "mkv" | "avi" | "mov" | "webm" | "flv" | "wmv" | "m4v" => "videos",
        "jpg" | "jpeg" | "png" | "webp" | "gif" | "svg" | "bmp" | "ico" | "heic" => "pictures",
        "mp3" | "wav" | "flac" | "aac" | "ogg" | "m4a" | "opus" => "music",
        "pdf" | "doc" | "docx" | "ppt" | "pptx" | "txt" | "xlsx" | "xls" | "csv" | "md"
        | "rtf" | "epub" => "documents",
        "iso" | "pak" | "rom" | "nsp" | "xci" => "games",
        _ => "others",
    }
}

/// Resolves the final save directory inside `Downloads/Zentra/<Subfolder>` when
/// smart sorting is enabled.
pub fn resolve_smart_folder(base_dir: &Path, category: &str, smart_sort: bool) -> PathBuf {
    if !smart_sort {
        return base_dir.to_path_buf();
    }
    base_dir.join(smart_category_folder(category))
}

/// Resolves a filename strictly inside `base_dir`, preventing path traversal.
pub fn resolve_safe_destination(base_dir: &Path, filename: &str) -> Option<PathBuf> {
    let safe_name = sanitize_filename(filename);
    let candidate = Path::new(&safe_name);
    if candidate.components().count() != 1 {
        return None;
    }
    match candidate.components().next()? {
        Component::Normal(name) => Some(base_dir.join(name)),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_valid_https_and_http() {
        assert!(validate_http_url("https://example.com/archive.zip").is_ok());
        assert!(validate_http_url("http://example.com/file.pdf").is_ok());
    }

    #[test]
    fn blocks_unsafe_schemes_and_loopback() {
        assert!(validate_http_url("file:///etc/passwd").is_err());
        assert!(validate_http_url("javascript:alert(1)").is_err());
        assert!(validate_http_url("data:text/plain,hi").is_err());
        assert!(validate_http_url("http://localhost:8080/test").is_err());
        assert!(validate_http_url("http://127.0.0.1/test").is_err());
        assert!(validate_http_url("https://user:pass@example.com/a").is_err());
    }

    #[test]
    fn sanitizes_traversal_and_reserved_names() {
        assert_eq!(sanitize_filename("../../evil.exe"), "evil.exe");
        assert_eq!(sanitize_filename("CON.txt"), "_CON.txt");
        assert_eq!(sanitize_filename("bad:name*?.zip"), "bad_name__.zip");
        assert_eq!(sanitize_filename("..."), "download.bin");
    }

    #[test]
    fn resolves_inside_base_dir() {
        let base = Path::new("/tmp/downloads");
        let resolved = resolve_safe_destination(base, "../secret.txt").unwrap();
        assert_eq!(resolved, PathBuf::from("/tmp/downloads/secret.txt"));
    }

    #[test]
    fn routes_smart_category_folders_safely() {
        let root = Path::new("/tmp/Downloads/Zentra");
        assert_eq!(
            resolve_smart_folder(root, "applications", true),
            PathBuf::from("/tmp/Downloads/Zentra/Applications")
        );
        assert_eq!(
            resolve_smart_folder(root, "videos", true),
            PathBuf::from("/tmp/Downloads/Zentra/Videos")
        );
        assert_eq!(
            resolve_smart_folder(root, "pictures", true),
            PathBuf::from("/tmp/Downloads/Zentra/Pictures")
        );
        assert_eq!(
            resolve_smart_folder(root, "music", true),
            PathBuf::from("/tmp/Downloads/Zentra/Music")
        );
        assert_eq!(
            resolve_smart_folder(root, "documents", true),
            PathBuf::from("/tmp/Downloads/Zentra/Documents")
        );
        assert_eq!(
            resolve_smart_folder(root, "games", true),
            PathBuf::from("/tmp/Downloads/Zentra/Games")
        );
        // Traversal or unknown category always falls back to Others.
        assert_eq!(
            resolve_smart_folder(root, "../../Windows", true),
            PathBuf::from("/tmp/Downloads/Zentra/Others")
        );
        assert_eq!(detect_category_from_filename("setup.exe"), "applications");
        assert_eq!(detect_category_from_filename("notes.pdf"), "documents");
        assert_eq!(detect_category_from_filename("archive.zip"), "others");
    }
}
