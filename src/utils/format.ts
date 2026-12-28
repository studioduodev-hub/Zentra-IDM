import type { DownloadCategory, UrlValidationResult } from "../types/download";

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) {
    return "Unknown";
  }
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );
  const value = bytes / Math.pow(1024, exponent);
  return `${value >= 100 || exponent === 0 ? value.toFixed(0) : value.toFixed(2)} ${units[exponent]}`;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!bytesPerSec || bytesPerSec <= 0) return "0 B/s";
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(
  totalBytes: number | null,
  downloadedBytes: number,
  speedBytesPerSec: number
): string {
  if (!totalBytes || speedBytesPerSec <= 0) return "—";
  const remaining = Math.max(0, totalBytes - downloadedBytes);
  if (remaining === 0) return "0s";
  const seconds = Math.ceil(remaining / speedBytesPerSec);
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
}

export function getProgressPercent(
  downloadedBytes: number,
  totalBytes: number | null
): number {
  if (!totalBytes || totalBytes <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((downloadedBytes / totalBytes) * 100)));
}

export function sanitizeFilenameClient(input: string): string {
  const base = input.split(/[/\\]/).pop()?.trim() ?? "";
  let cleaned = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    if ('<>:"/\\|?*'.includes(ch) || code < 32 || code === 127) {
      cleaned += "_";
    } else {
      cleaned += ch;
    }
  }
  const trimmed = cleaned.trim().replace(/^\.+|\.+$/g, "").trim();
  if (!trimmed) return "download.bin";

  const stem = trimmed.split(".")[0].toUpperCase();
  const reserved = new Set([
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9",
  ]);
  const safe = reserved.has(stem) ? `_${trimmed}` : trimmed;
  return safe.length > 200 ? safe.slice(0, 200) : safe;
}

/**
 * Maps a filename extension strictly to one of the 7 smart folders inside
 * `Downloads/Zentra/`.
 */
export function detectCategoryFromFilename(filename: string): DownloadCategory {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  if (["exe", "msi", "dmg", "pkg", "appimage", "deb", "rpm", "apk", "apks", "xapk", "ipa"].includes(ext)) {
    return "applications";
  }
  if (["mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v"].includes(ext)) {
    return "videos";
  }
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp", "ico", "heic"].includes(ext)) {
    return "pictures";
  }
  if (["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus"].includes(ext)) {
    return "music";
  }
  if (["pdf", "doc", "docx", "ppt", "pptx", "txt", "xlsx", "xls", "csv", "md", "rtf", "epub"].includes(ext)) {
    return "documents";
  }
  if (["iso", "pak", "rom", "nsp", "xci"].includes(ext)) {
    return "games";
  }
  return "others";
}

/**
 * Infers a smart category from MIME `Content-Type` header when URL has no extension.
 */
export function detectCategoryFromMime(contentType?: string | null): DownloadCategory | null {
  const ct = String(contentType || "").split(";")[0].trim().toLowerCase();
  if (!ct) return null;
  if (ct.startsWith("image/")) return "pictures";
  if (ct.startsWith("video/")) return "videos";
  if (ct.startsWith("audio/")) return "music";
  if (
    ct === "application/pdf" ||
    ct.includes("wordprocessingml") ||
    ct.includes("spreadsheetml") ||
    ct.includes("presentationml") ||
    ct === "application/msword" ||
    ct === "text/plain" ||
    ct === "text/csv" ||
    ct === "application/epub+zip"
  ) {
    return "documents";
  }
  if (
    ct === "application/vnd.android.package-archive" ||
    ct === "application/x-msdownload" ||
    ct === "application/vnd.microsoft.portable-executable" ||
    ct === "application/x-apple-diskimage"
  ) {
    return "applications";
  }
  return null;
}

/**
 * Quick client-side category guess from well-known image/doc URLs before the probe finishes.
 */
export function detectCategoryFromUrl(rawUrl: string): DownloadCategory | null {
  try {
    const u = new URL(rawUrl.trim());
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (
      (h.includes("unsplash.com") && (p.includes("/photos/") || h.startsWith("images."))) ||
      (h.includes("pexels.com") && p.includes("/photo/")) ||
      (h.includes("pixabay.com") && p.includes("/photos/")) ||
      h === "images.pexels.com" ||
      h === "i.imgur.com" ||
      p.includes("/image/")
    ) {
      return "pictures";
    }
    const byExt = detectCategoryFromFilename(p.split("/").pop() || "");
    if (byExt !== "others") return byExt;
    return null;
  } catch {
    return null;
  }
}

export function validateDownloadUrlClient(rawUrl: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: "Please enter an HTTP or HTTPS URL." };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: "Invalid URL format. Include https:// or http://" };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      valid: false,
      error: `Blocked scheme "${parsed.protocol}". Only http:// and https:// are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      error: "URLs containing embedded username or password are blocked by default.",
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1"
  ) {
    return {
      valid: false,
      error: "Loopback/localhost URLs are blocked by the default security policy.",
    };
  }

  const segment =
    parsed.pathname
      .split("/")
      .filter(Boolean)
      .pop() || "download.bin";

  return {
    valid: true,
    normalizedUrl: parsed.toString(),
    host: parsed.host,
    suggestedFilename: sanitizeFilenameClient(decodeURIComponent(segment)),
  };
}

export const CATEGORY_LABELS: Record<DownloadCategory, string> = {
  applications: "Applications",
  videos: "Videos",
  pictures: "Pictures",
  music: "Music",
  documents: "Documents",
  games: "Games",
  others: "Others",
};

export interface SampleTestFile {
  id: string;
  label: string;
  sizeLabel: string;
  url: string;
  filename: string;
  category: DownloadCategory;
}

/**
 * Verified safe, public, direct test download samples (no copyrighted content,
 * no scary audio clips!).
 */
export const SAFE_TEST_DOWNLOADS: SampleTestFile[] = [
  {
    id: "test-img",
    label: "Test Image",
    sizeLabel: "8 KB PNG",
    url: "https://httpbin.org/image/png",
    filename: "zentra-sample-photo.png",
    category: "pictures",
  },
  {
    id: "test-pdf",
    label: "Test PDF",
    sizeLabel: "13 KB PDF",
    url: "https://www.w3.org/WAI/ER/tests/xhtml/testfiles/resources/pdf/dummy.pdf",
    filename: "zentra-sample-doc.pdf",
    category: "documents",
  },
  {
    id: "test-video",
    label: "Test Video",
    sizeLabel: "1.1 MB MP4",
    url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
    filename: "zentra-flower-sample.mp4",
    category: "videos",
  },
  {
    id: "test-25mb",
    label: "Test Binary",
    sizeLabel: "2.5 MB BIN",
    url: "https://speed.cloudflare.com/__down?bytes=2621440",
    filename: "zentra-speedtest-2.5mb.bin",
    category: "others",
  },
];

/**
 * Distinguishes site permission / sign-in / DRM blocks from genuine network errors
 * so the UI can show a calm, honest notice instead of a scary red "MEDIA_FAILED" box.
 */
export function isPermissionBlockedError(
  errorCode?: string | null,
  errorMessage?: string | null
): boolean {
  if (errorCode === "SITE_BLOCKED") return true;
  const msg = String(errorMessage || "").toLowerCase();
  if (!msg) return false;
  return (
    msg.includes("sign-in") ||
    msg.includes("sign in") ||
    msg.includes("verification") ||
    msg.includes("not a bot") ||
    msg.includes("permission") ||
    msg.includes("unavailable") ||
    msg.includes("private") ||
    msg.includes("restricted") ||
    msg.includes("region") ||
    msg.includes("members") ||
    msg.includes("login") ||
    msg.includes("doesn't allow")
  );
}

/** Never exposes personal disk paths (like C:\Users\name\...) in the UI. */
export function formatShortLocation(
  category: DownloadCategory,
  smartSort = true
): string {
  return smartSort
    ? `Zentra / ${CATEGORY_LABELS[category] ?? "Others"}`
    : "Zentra";
}

/** Friendly completed-popup title matched to the downloaded file category. */
export function formatCompleteHeading(category: DownloadCategory): string {
  switch (category) {
    case "videos":
      return "Your video has been downloaded";
    case "music":
      return "Your song has been downloaded";
    case "pictures":
      return "Your image has been downloaded";
    case "documents":
      return "Your document has been downloaded";
    case "applications":
      return "Your app has been downloaded";
    case "games":
      return "Your game has been downloaded";
    default:
      return "Your file has been downloaded";
  }
}
