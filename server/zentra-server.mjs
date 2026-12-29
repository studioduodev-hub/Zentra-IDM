// Zentra Local Real Download Engine Server (Zero external npm dependencies!)
// Uses Node.js built-ins + system yt-dlp/ffmpeg when available.
// Runs on http://127.0.0.1:49322 and saves REAL files into:
//   <User Downloads>/Zentra/{Applications, Videos, Pictures, Music, Documents, Games, Others}

import http from "node:http";
import https from "node:https";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(PROJECT_ROOT, "data");
const STATE_FILE = path.join(DATA_DIR, "zentra-state.json");

const PORT = 49322;
const HOST = "127.0.0.1";
const MAX_REDIRECTS = 8;
const MIN_SEGMENTED_BYTES = 512 * 1024; // 512 KB threshold for parallel chunking
const STREAM_BUFFER_BYTES = 1024 * 1024; // 1 MB disk I/O buffer for max real throughput

// Persistent HTTP/HTTPS Keep-Alive pools (avoids repeated TCP/TLS handshakes)
const HTTP_AGENT = new http.Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 32 });
const HTTPS_AGENT = new https.Agent({ keepAlive: true, maxSockets: 64, maxFreeSockets: 32 });

const SMART_FOLDERS = [
  "Applications",
  "Videos",
  "Pictures",
  "Music",
  "Documents",
  "Games",
  "Others",
];

function getZentraRootDir() {
  return path.join(os.homedir(), "Downloads", "Zentra");
}

function ensureSmartFolders(rootDir) {
  fs.mkdirSync(rootDir, { recursive: true });
  for (const name of SMART_FOLDERS) {
    fs.mkdirSync(path.join(rootDir, name), { recursive: true });
  }
}

function smartFolderName(category) {
  switch (String(category || "").trim().toLowerCase()) {
    case "applications":
    case "programs":
    case "apks":
      return "Applications";
    case "videos":
      return "Videos";
    case "pictures":
    case "images":
      return "Pictures";
    case "music":
      return "Music";
    case "documents":
      return "Documents";
    case "games":
      return "Games";
    default:
      return "Others";
  }
}

function detectCategoryFromFilename(filename) {
  const ext = (filename.split(".").pop() || "").toLowerCase();
  if (["exe", "msi", "dmg", "pkg", "appimage", "deb", "rpm", "apk", "apks", "xapk", "ipa"].includes(ext)) return "applications";
  if (["mp4", "mkv", "avi", "mov", "webm", "flv", "wmv", "m4v"].includes(ext)) return "videos";
  if (["jpg", "jpeg", "png", "webp", "gif", "svg", "bmp", "ico", "heic"].includes(ext)) return "pictures";
  if (["mp3", "wav", "flac", "aac", "ogg", "m4a", "opus"].includes(ext)) return "music";
  if (["pdf", "doc", "docx", "ppt", "pptx", "txt", "xlsx", "xls", "csv", "md", "rtf", "epub"].includes(ext)) return "documents";
  if (["iso", "pak", "rom", "nsp", "xci"].includes(ext)) return "games";
  return "others";
}

function sanitizeFilename(input) {
  const base = String(input || "").split(/[/\\]/).pop().trim();
  let cleaned = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    if ('<>:"/\\|?*'.includes(ch) || code < 32 || code === 127) cleaned += "_";
    else cleaned += ch;
  }
  const trimmed = cleaned.trim().replace(/^\.+|\.+$/g, "").trim();
  if (!trimmed) return "download.bin";
  const stem = trimmed.split(".")[0].toUpperCase();
  const reserved = new Set([
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
  ]);
  const safe = reserved.has(stem) ? `_${trimmed}` : trimmed;
  return safe.length > 200 ? safe.slice(0, 200) : safe;
}

function validateHttpUrl(raw) {
  if (!raw || typeof raw !== "string") throw new Error("URL cannot be empty.");
  let parsed;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error("Invalid URL format. Include https:// or http://");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported scheme '${parsed.protocol}'. Only http and https are allowed.`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded username/password in URL is blocked.");
  }
  const h = parsed.hostname.toLowerCase();
  if (h === "localhost" || h === "127.0.0.1" || h === "::1" || h === "[::1]") {
    throw new Error("Loopback/localhost URLs are blocked by default policy.");
  }
  return parsed;
}

function extractFilenameFromUrl(parsedUrl) {
  const seg = parsedUrl.pathname.split("/").filter(Boolean).pop() || "download.bin";
  try {
    return sanitizeFilename(decodeURIComponent(seg));
  } catch {
    return sanitizeFilename(seg);
  }
}

function parseContentDisposition(header) {
  if (!header) return null;
  const star = /filename\*\s*=\s*[^']+'[^']*'([^;]+)/i.exec(header);
  if (star && star[1]) {
    try {
      return sanitizeFilename(decodeURIComponent(star[1].trim().replace(/^"|"$/g, "")));
    } catch {
      return sanitizeFilename(star[1].trim());
    }
  }
  const match = /filename\s*=\s*"?([^";]+)"?/i.exec(header);
  if (match && match[1]) return sanitizeFilename(match[1].trim());
  return null;
}

function resolveNonConflictingPath(desiredPath) {
  if (!fs.existsSync(desiredPath)) return desiredPath;
  const dir = path.dirname(desiredPath);
  const ext = path.extname(desiredPath);
  const stem = path.basename(desiredPath, ext);
  for (let i = 1; i < 10000; i++) {
    const candidate = path.join(dir, `${stem} (${i})${ext}`);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return desiredPath;
}

function splitByteRanges(totalBytes, parts) {
  const n = Math.max(1, Math.min(parts, totalBytes));
  const base = Math.floor(totalBytes / n);
  const rem = totalBytes % n;
  const ranges = [];
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const len = base + (i < rem ? 1 : 0);
    const end = cursor + len - 1;
    ranges.push({ index: i, start: cursor, end, downloaded: 0, status: "pending" });
    cursor = end + 1;
  }
  return ranges;
}

// ---------- Persistent State (Survives app close & Windows restart!) ----------
let state = {
  downloads: [],
  segments: {}, // downloadId -> [{ index, start, end, downloaded, status }]
  statsHistory: [], // append-only log: survives file delete & history clear!
  settings: null,
  engineConfig: {
    connectionsPerDownload: 8,
    maxConcurrentDownloads: 3,
    globalSpeedLimitKbps: 0,
    maxRetries: 3,
    requestTimeoutSec: 30,
    verifyContentLength: true,
    cleanTempOnCancel: false,
  },
};

function recordCompletedStat(record) {
  if (!record || !record.id) return;
  if (!Array.isArray(state.statsHistory)) state.statsHistory = [];
  if (state.statsHistory.some((e) => e.id === record.id)) return;
  const bytes = Math.max(0, Number(record.totalBytes || record.downloadedBytes || 0));
  state.statsHistory.push({
    id: record.id,
    filename: record.safeFilename || "download",
    host: record.host || "unknown",
    category: record.category || "others",
    bytes,
    completedAt: record.updatedAt || new Date().toISOString(),
  });
  // Cap at 5,000 entries to keep state JSON crisp and fast
  if (state.statsHistory.length > 5000) {
    state.statsHistory = state.statsHistory.slice(-5000);
  }
}

function buildStatsReport() {
  const entries = Array.isArray(state.statsHistory) ? state.statsHistory : [];
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const weekCutoff = startOfToday - 6 * 24 * 60 * 60 * 1000;
  const monthCutoff = startOfToday - 29 * 24 * 60 * 60 * 1000;

  let todayBytes = 0;
  let todayFiles = 0;
  let weekBytes = 0;
  let weekFiles = 0;
  let monthBytes = 0;
  let monthFiles = 0;
  let allTimeBytes = 0;
  let allTimeFiles = 0;

  const dailyMap = new Map();
  for (let i = 29; i >= 0; i--) {
    const d = new Date(startOfToday - i * 24 * 60 * 60 * 1000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    dailyMap.set(key, { date: key, bytes: 0, files: 0 });
  }

  const siteMap = new Map();
  const catMap = new Map();

  for (const e of entries) {
    const bytes = Math.max(0, Number(e.bytes) || 0);
    const ts = new Date(e.completedAt || 0).getTime();
    allTimeBytes += bytes;
    allTimeFiles += 1;

    if (ts >= startOfToday) {
      todayBytes += bytes;
      todayFiles += 1;
    }
    if (ts >= weekCutoff) {
      weekBytes += bytes;
      weekFiles += 1;
    }
    if (ts >= monthCutoff) {
      monthBytes += bytes;
      monthFiles += 1;
      const d = new Date(ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const bucket = dailyMap.get(key);
      if (bucket) {
        bucket.bytes += bytes;
        bucket.files += 1;
      }
    }

    const host = String(e.host || "unknown").toLowerCase();
    const prevSite = siteMap.get(host) || { host, bytes: 0, files: 0 };
    prevSite.bytes += bytes;
    prevSite.files += 1;
    siteMap.set(host, prevSite);

    const cat = String(e.category || "others").toLowerCase();
    const prevCat = catMap.get(cat) || { category: cat, bytes: 0, files: 0 };
    prevCat.bytes += bytes;
    prevCat.files += 1;
    catMap.set(cat, prevCat);
  }

  const topSites = Array.from(siteMap.values())
    .sort((a, b) => b.bytes - a.bytes || b.files - a.files)
    .slice(0, 8);
  const byCategory = Array.from(catMap.values()).sort(
    (a, b) => b.bytes - a.bytes || b.files - a.files
  );
  const recentHistory = [...entries]
    .sort((a, b) => new Date(b.completedAt || 0).getTime() - new Date(a.completedAt || 0).getTime())
    .slice(0, 30);

  return {
    todayBytes,
    todayFiles,
    weekBytes,
    weekFiles,
    monthBytes,
    monthFiles,
    allTimeBytes,
    allTimeFiles,
    daily30: Array.from(dailyMap.values()),
    topSites,
    byCategory,
    recentHistory,
  };
}

const STATE_BACKUP_FILE = path.join(DATA_DIR, "zentra-state.bak.json");

function reconcileRecordBytesFromDisk(d) {
  const segs = state.segments[d.id];
  if (Array.isArray(segs) && segs.length > 0) {
    let totalDl = 0;
    for (const s of segs) {
      const p = segmentPath(d.destination, s.index);
      const expectedLen = Math.max(0, s.end - s.start + 1);
      if (fs.existsSync(p)) {
        const sz = Math.min(fs.statSync(p).size, expectedLen);
        s.downloaded = sz;
        s.status = sz >= expectedLen ? "completed" : "paused";
        totalDl += sz;
      } else {
        s.downloaded = 0;
        s.status = "pending";
      }
    }
    d.downloadedBytes = totalDl;
    d.segments = segs.map((s) => ({
      index: s.index,
      start: s.start,
      end: s.end,
      downloaded: s.downloaded,
      status: s.status,
    }));
    return;
  }
  const partPath = d.tempPath || `${d.destination}.zentra.part`;
  if (fs.existsSync(partPath)) {
    d.downloadedBytes = fs.statSync(partPath).size;
  }
}

function loadState() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  ensureSmartFolders(getZentraRootDir());
  const tryLoad = (file) => {
    if (!fs.existsSync(file)) return null;
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {
      return null;
    }
  };
  const parsed = tryLoad(STATE_FILE) || tryLoad(STATE_BACKUP_FILE);
  if (parsed) {
    state = {
      ...state,
      ...parsed,
      downloads: Array.isArray(parsed.downloads) ? parsed.downloads : [],
      segments: parsed.segments || {},
      statsHistory: Array.isArray(parsed.statsHistory) ? parsed.statsHistory : [],
      engineConfig: { ...state.engineConfig, ...(parsed.engineConfig || {}) },
    };
    // Crash / full Windows reboot recovery:
    // Any interrupted download flips safely to "paused" and reconciles REAL byte offsets from disk!
    for (const d of state.downloads) {
      if (d.status === "downloading") {
        d.status = "paused";
        d.speedBytesPerSec = 0;
      }
      if (d.status !== "completed") {
        reconcileRecordBytesFromDisk(d);
      } else {
        recordCompletedStat(d);
      }
    }
  }
  saveState();
}

function saveState() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const serialized = JSON.stringify(state, null, 2);
    const tmp = `${STATE_FILE}.tmp`;
    // Crash-safe atomic write with fsync so sudden power loss / reboot never truncates state
    const fd = fs.openSync(tmp, "w");
    try {
      fs.writeFileSync(fd, serialized, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(STATE_FILE)) {
      try { fs.copyFileSync(STATE_FILE, STATE_BACKUP_FILE); } catch {}
    }
    fs.renameSync(tmp, STATE_FILE);
  } catch (err) {
    console.error("Failed to save state:", err.message);
  }
}

// ---------- SSE Realtime Clients ----------
const sseClients = new Set();

function broadcast(eventName, payload) {
  const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

function emitUpdated(id) {
  const rec = state.downloads.find((d) => d.id === id);
  if (rec) broadcast("download-updated", rec);
}

// ---------- Active Tasks & Rate Limiter ----------
const activeTasks = new Map(); // id -> { aborted: boolean, requests: Set, proc?: ChildProcess }

let rateWindowStart = Date.now();
let rateWindowBytes = 0;

async function applySpeedLimit(bytes) {
  const limitKbps = Number(state.engineConfig.globalSpeedLimitKbps) || 0;
  if (limitKbps <= 0) return;
  const maxPerSec = limitKbps * 1024;
  const now = Date.now();
  if (now - rateWindowStart >= 1000) {
    rateWindowStart = now;
    rateWindowBytes = 0;
  }
  rateWindowBytes += bytes;
  if (rateWindowBytes > maxPerSec) {
    const waitMs = Math.max(10, 1000 - (Date.now() - rateWindowStart));
    await new Promise((r) => setTimeout(r, waitMs));
    rateWindowStart = Date.now();
    rateWindowBytes = 0;
  }
}

// ---------- Real CPU & Disk Space ----------
let lastCpuInfo = os.cpus();

function getCpuUsage() {
  const current = os.cpus();
  let idleDiff = 0;
  let totalDiff = 0;
  for (let i = 0; i < current.length; i++) {
    const prev = lastCpuInfo[i] || current[i];
    const curr = current[i];
    const prevTotal = Object.values(prev.times).reduce((a, b) => a + b, 0);
    const currTotal = Object.values(curr.times).reduce((a, b) => a + b, 0);
    idleDiff += curr.times.idle - prev.times.idle;
    totalDiff += currTotal - prevTotal;
  }
  lastCpuInfo = current;
  const pct = totalDiff > 0 ? Math.max(0, Math.min(100, (1 - idleDiff / totalDiff) * 100)) : 0;
  return { usagePercent: Number(pct.toFixed(1)), coreCount: current.length };
}

function getDiskSpace(targetDir) {
  const dir = targetDir && fs.existsSync(targetDir) ? targetDir : getZentraRootDir();
  ensureSmartFolders(getZentraRootDir());
  try {
    const st = fs.statfsSync(dir);
    const total = st.blocks * st.bsize;
    const avail = st.bavail * st.bsize;
    const used = Math.max(0, total - avail);
    const usedPercent = total > 0 ? Math.round((used / total) * 100) : 0;
    return {
      mountPoint: path.parse(dir).root || dir,
      totalBytes: total,
      availableBytes: avail,
      usedBytes: used,
      usedPercent,
    };
  } catch {
    return null;
  }
}

// ---------- HTTP Helper with Safe Redirects ----------
function requestWithRedirects(rawUrl, options = {}, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = validateHttpUrl(rawUrl);
    } catch (err) {
      return reject(err);
    }

    const lib = parsed.protocol === "https:" ? https : http;
    const agent = parsed.protocol === "https:" ? HTTPS_AGENT : HTTP_AGENT;
    const timeoutMs = Math.max(5, Number(state.engineConfig.requestTimeoutSec) || 30) * 1000;
    const req = lib.request(
      parsed,
      {
        agent,
        method: options.method || "GET",
        headers: {
          "User-Agent": "Zentra/0.3.0 (Windows NT 10.0)",
          Connection: "keep-alive",
          ...(options.headers || {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectCount >= MAX_REDIRECTS) {
            return reject(new Error("Too many redirects (limit 8)."));
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          return resolve(requestWithRedirects(nextUrl, options, redirectCount + 1));
        }
        resolve({ res, req, finalUrl: parsed.toString() });
      }
    );

    if (options.trackSet) options.trackSet.add(req);
    req.on("socket", (sock) => {
      try { sock.setNoDelay(true); } catch {}
    });
    req.on("timeout", () => {
      req.destroy(new Error("Request timed out."));
    });
    req.on("error", reject);
    req.end();
  });
}

function extensionFromContentType(ct) {
  const mime = String(ct || "").split(";")[0].trim().toLowerCase();
  const map = {
    "image/jpeg": "jpg",
    "image/jpg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/svg+xml": "svg",
    "image/bmp": "bmp",
    "image/avif": "avif",
    "image/heic": "heic",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
    "video/x-matroska": "mkv",
    "video/x-msvideo": "avi",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/flac": "flac",
    "audio/ogg": "ogg",
    "audio/opus": "opus",
    "application/pdf": "pdf",
    "application/msword": "doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
    "application/vnd.ms-excel": "xls",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
    "application/vnd.ms-powerpoint": "ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
    "application/epub+zip": "epub",
    "text/plain": "txt",
    "text/csv": "csv",
    "application/zip": "zip",
    "application/x-rar-compressed": "rar",
    "application/x-7z-compressed": "7z",
    "application/vnd.android.package-archive": "apk",
    "application/x-msdownload": "exe",
    "application/vnd.microsoft.portable-executable": "exe",
    "application/x-apple-diskimage": "dmg",
  };
  return map[mime] || null;
}

function categoryFromContentType(ct) {
  const mime = String(ct || "").split(";")[0].trim().toLowerCase();
  if (!mime) return null;
  if (mime.startsWith("image/")) return "pictures";
  if (mime.startsWith("video/")) return "videos";
  if (mime.startsWith("audio/")) return "music";
  if (
    mime === "application/pdf" ||
    mime === "application/msword" ||
    mime === "application/epub+zip" ||
    mime === "text/plain" ||
    mime === "text/csv" ||
    mime.includes("wordprocessingml") ||
    mime.includes("spreadsheetml") ||
    mime.includes("presentationml")
  ) {
    return "documents";
  }
  if (
    mime === "application/vnd.android.package-archive" ||
    mime === "application/x-msdownload" ||
    mime === "application/vnd.microsoft.portable-executable" ||
    mime === "application/x-apple-diskimage"
  ) {
    return "applications";
  }
  return null;
}

function ensureFileExtension(name, ext) {
  const base = sanitizeFilename(name || "download");
  if (!ext) return base;
  if (/\.[a-zA-Z0-9]{2,5}$/.test(base)) return base;
  return sanitizeFilename(`${base}.${ext}`);
}

function decodeHtmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function extractMetaTag(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${escaped}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${escaped}["']`, "i"),
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m && m[1]) return decodeHtmlEntities(m[1].trim());
  }
  return null;
}

function extractHtmlMediaSrc(html) {
  const patterns = [
    /<video[^>]+src=["']([^"']+\.(?:mp4|webm|mov|m4v)(?:\?[^"']*)?)["']/i,
    /<source[^>]+src=["']([^"']+\.(?:mp4|webm|mov|m4v)(?:\?[^"']*)?)["']/i,
    /<audio[^>]+src=["']([^"']+\.(?:mp3|m4a|wav|ogg|flac|opus)(?:\?[^"']*)?)["']/i,
    /<source[^>]+src=["']([^"']+\.(?:mp3|m4a|wav|ogg|flac|opus)(?:\?[^"']*)?)["']/i,
  ];
  for (const re of patterns) {
    const m = re.exec(html);
    if (m && m[1]) return decodeHtmlEntities(m[1].trim());
  }
  return null;
}

async function fetchHtmlHeadSnippet(url, maxBytes = 160 * 1024) {
  const { res, finalUrl } = await requestWithRedirects(url, {
    method: "GET",
    headers: { Accept: "text/html,application/xhtml+xml" },
  });
  return await new Promise((resolve) => {
    let bytes = 0;
    const chunks = [];
    const done = () => {
      res.destroy();
      resolve({ html: Buffer.concat(chunks).toString("utf8"), finalUrl, status: res.statusCode || 0 });
    };
    res.on("data", (c) => {
      chunks.push(c);
      bytes += c.length;
      if (bytes >= maxBytes) done();
    });
    res.on("end", () => resolve({ html: Buffer.concat(chunks).toString("utf8"), finalUrl, status: res.statusCode || 0 }));
    res.on("error", () => resolve({ html: Buffer.concat(chunks).toString("utf8"), finalUrl, status: res.statusCode || 0 }));
  });
}

async function probeDirectHeader(rawUrl) {
  const parsed = validateHttpUrl(rawUrl);
  let result;
  try {
    result = await requestWithRedirects(parsed.toString(), { method: "HEAD" });
    if ((result.res.statusCode || 0) >= 400) {
      result.res.resume();
      result = await requestWithRedirects(parsed.toString(), {
        method: "GET",
        headers: { Range: "bytes=0-0" },
      });
    }
  } catch {
    result = await requestWithRedirects(parsed.toString(), {
      method: "GET",
      headers: { Range: "bytes=0-0" },
    });
  }
  const { res, finalUrl } = result;
  const status = res.statusCode || 0;
  res.resume();
  const headers = res.headers;
  const acceptRanges = String(headers["accept-ranges"] || "").toLowerCase() === "bytes" || status === 206;
  let totalBytes = null;
  if (headers["content-range"]) {
    const m = /\/(\d+)/.exec(String(headers["content-range"]));
    if (m) totalBytes = Number(m[1]);
  } else if (headers["content-length"]) {
    const n = Number(headers["content-length"]);
    if (Number.isFinite(n) && n > 0) totalBytes = n;
  }
  return { status, finalUrl, headers, acceptRanges, totalBytes };
}

async function probeUrl(rawUrl) {
  try {
    const info = await probeDirectHeader(rawUrl);
    const finalParsed = new URL(info.finalUrl);
    const rawContentType = String(info.headers["content-type"] || "");
    const mime = rawContentType.split(";")[0].trim().toLowerCase();

    // If URL points to an HTML page (e.g. Unsplash/Pexels photo page), resolve og:video / og:image safely
    if (mime === "text/html" || mime === "application/xhtml+xml") {
      if (finalParsed.pathname.includes(".within.website") || info.status === 401 || info.status === 403) {
        return {
          valid: false,
          acceptsRanges: false,
          error: "This page is protected by a browser check. Right-click the image and copy its direct image address.",
        };
      }
      try {
        const page = await fetchHtmlHeadSnippet(info.finalUrl);
        const ogVideo = extractMetaTag(page.html, "og:video:secure_url") || extractMetaTag(page.html, "og:video");
        const htmlMedia = extractHtmlMediaSrc(page.html);
        const ogImage = extractMetaTag(page.html, "og:image:secure_url") || extractMetaTag(page.html, "og:image") || extractMetaTag(page.html, "twitter:image");
        const ogTitle =
          extractMetaTag(page.html, "og:title") ||
          (/<title[^>]*>([^<]+)<\/title>/i.exec(page.html)?.[1] ? decodeHtmlEntities(/<title[^>]*>([^<]+)<\/title>/i.exec(page.html)[1]) : null);

        const candidate = ogVideo || htmlMedia || ogImage;
        if (candidate) {
          const resolvedUrl = new URL(candidate, page.finalUrl).toString();
          validateHttpUrl(resolvedUrl);
          const mediaHead = await probeDirectHeader(resolvedUrl);
          const mediaMime = String(mediaHead.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
          if (
            mediaHead.status >= 200 &&
            mediaHead.status < 400 &&
            (mediaMime.startsWith("image/") || mediaMime.startsWith("video/") || mediaMime.startsWith("audio/"))
          ) {
            const mediaExt =
              extensionFromContentType(mediaMime) ||
              (mediaMime.startsWith("video/") ? "mp4" : mediaMime.startsWith("audio/") ? "mp3" : "jpg");
            const cleanTitle = (ogTitle || extractFilenameFromUrl(finalParsed))
              .replace(/\s*[|\-–]\s*(Unsplash|Pexels|Pixabay|Imgur).*$/i, "")
              .trim();
            const suggestedFilename = ensureFileExtension(cleanTitle || extractFilenameFromUrl(finalParsed), mediaExt);
            const category = mediaMime.startsWith("video/")
              ? "videos"
              : mediaMime.startsWith("audio/")
                ? "music"
                : "pictures";
            return {
              valid: true,
              finalUrl: mediaHead.finalUrl,
              host: new URL(mediaHead.finalUrl).host,
              suggestedFilename,
              totalBytes: mediaHead.totalBytes,
              contentType: mediaHead.headers["content-type"] || null,
              acceptsRanges: mediaHead.acceptRanges,
              etag: mediaHead.headers["etag"] || null,
              lastModified: mediaHead.headers["last-modified"] || null,
              category,
              previewUrl: category === "pictures" ? mediaHead.finalUrl : null,
              isResolvedPage: true,
              error: null,
            };
          }
        }
      } catch {
        // Fall through to clean webpage warning below
      }

      return {
        valid: false,
        acceptsRanges: false,
        error: "This looks like a webpage, not a direct file link. Right-click the video, image, or file and copy its direct link.",
      };
    }

    const cdName = parseContentDisposition(info.headers["content-disposition"]);
    const rawName = cdName || extractFilenameFromUrl(finalParsed);
    const mimeExt = extensionFromContentType(mime);
    const suggestedFilename = mimeExt ? ensureFileExtension(rawName, mimeExt) : rawName;
    const byExt = detectCategoryFromFilename(suggestedFilename);
    const category = byExt !== "others" ? byExt : categoryFromContentType(mime) || "others";

    return {
      valid: info.status >= 200 && info.status < 400,
      finalUrl: info.finalUrl,
      host: finalParsed.host,
      suggestedFilename,
      totalBytes: info.totalBytes,
      contentType: info.headers["content-type"] || null,
      acceptsRanges: info.acceptRanges,
      etag: info.headers["etag"] || null,
      lastModified: info.headers["last-modified"] || null,
      category,
      previewUrl: category === "pictures" && info.status >= 200 && info.status < 400 ? info.finalUrl : null,
      isResolvedPage: false,
      error: info.status >= 400 ? "Can't access this file link right now." : null,
    };
  } catch (err) {
    return {
      valid: false,
      acceptsRanges: false,
      error: err.message || "Couldn't inspect this link.",
    };
  }
}

// ---------- Real Download Runner (Parallel Chunks + Persistent Resume!) ----------
function segmentPath(finalDest, idx) {
  return `${finalDest}.seg${idx}.part`;
}

function pumpQueue() {
  const maxConc = Math.max(1, Math.min(8, Number(state.engineConfig.maxConcurrentDownloads) || 3));
  if (activeTasks.size >= maxConc) return;
  const queued = state.downloads
    .filter((d) => d.status === "queued" && !activeTasks.has(d.id))
    .sort((a, b) => {
      const pRank = (p) => (p === "high" ? 0 : p === "low" ? 2 : 1);
      return pRank(a.priority) - pRank(b.priority) || (a.queuePosition || 999) - (b.queuePosition || 999);
    });
  for (const next of queued) {
    if (activeTasks.size >= maxConc) break;
    if (next.formatId || isMediaPageUrl(next.url)) {
      if (!path.extname(next.destination)) {
        next.destination = `${next.destination}.mp4`;
        next.safeFilename = path.basename(next.destination);
      }
      runMediaDownload(next, next.formatId || "");
    } else {
      runDownload(next, false);
    }
  }
}

async function runDownload(record, resume = false) {
  if (activeTasks.has(record.id)) return;
  const ctx = { aborted: false, requests: new Set() };
  activeTasks.set(record.id, ctx);

  record.status = "downloading";
  record.errorCode = null;
  record.errorMessage = null;
  record.updatedAt = new Date().toISOString();
  saveState();
  emitUpdated(record.id);

  const maxRetries = Math.max(0, Math.min(10, Number(state.engineConfig.maxRetries) || 3));
  try {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const dir = path.dirname(record.destination);
        fs.mkdirSync(dir, { recursive: true });

        // Re-probe if size or range info unknown on fresh start
        if (!record.totalBytes && !resume) {
          const p = await probeUrl(record.url);
          if (p.valid) {
            if (p.totalBytes) record.totalBytes = p.totalBytes;
            record.acceptsRanges = Boolean(p.acceptsRanges);
            record.etag = p.etag || record.etag;
            record.lastModified = p.lastModified || record.lastModified;
            record.host = p.host || record.host;
          }
        }

        const existingSegs = state.segments[record.id];
        const connCount = Math.max(1, Math.min(16, Number(state.engineConfig.connectionsPerDownload) || 12));
        const useParallel =
          (Array.isArray(existingSegs) && existingSegs.length > 0 && record.acceptsRanges) ||
          (connCount > 1 && record.acceptsRanges && (record.totalBytes || 0) >= MIN_SEGMENTED_BYTES);

        if (useParallel && record.totalBytes >= MIN_SEGMENTED_BYTES) {
          const segs =
            Array.isArray(existingSegs) && existingSegs.length > 0
              ? existingSegs
              : splitByteRanges(record.totalBytes, connCount);
          state.segments[record.id] = segs;
          saveState();

          await runParallelDownload(record, segs, ctx);
        } else {
          await runSingleStreamDownload(record, resume || attempt > 0, ctx);
        }
        break;
      } catch (err) {
        if (ctx.aborted) break;
        const msg = String(err?.message || err);
        const permanent = /HTTP 40[0134]|Unsupported scheme|Invalid URL|blocked/i.test(msg);
        if (attempt < maxRetries && !permanent) {
          const waitMs = Math.min(8000, 1000 * Math.pow(2, attempt));
          record.errorMessage = `Retrying (${attempt + 1}/${maxRetries})…`;
          emitUpdated(record.id);
          await new Promise((r) => setTimeout(r, waitMs));
          if (ctx.aborted) break;
          continue;
        }
        record.status = "failed";
        record.speedBytesPerSec = 0;
        record.errorCode = "DOWNLOAD_ERROR";
        record.errorMessage = msg;
        record.updatedAt = new Date().toISOString();
        saveState();
        emitUpdated(record.id);
        break;
      }
    }
  } finally {
    activeTasks.delete(record.id);
    setTimeout(pumpQueue, 50);
  }
}

async function runParallelDownload(record, segs, ctx) {
  let lastReportTime = Date.now();
  let lastReportBytes = segs.reduce((sum, s) => {
    const p = segmentPath(record.destination, s.index);
    return sum + (fs.existsSync(p) ? fs.statSync(p).size : 0);
  }, 0);

  let lastSaveTime = Date.now();
  const reportTimer = setInterval(() => {
    if (ctx.aborted) return;
    const totalDl = segs.reduce((sum, s) => sum + s.downloaded, 0);
    const now = Date.now();
    const dt = Math.max(0.1, (now - lastReportTime) / 1000);
    const instant = Math.max(0, (totalDl - lastReportBytes) / dt);
    // Smooth EMA avoids flashing "0 B/s" between 250ms ticks on active chunks
    const speed =
      record.speedBytesPerSec > 0
        ? Math.round(record.speedBytesPerSec * 0.55 + instant * 0.45)
        : Math.round(instant);
    record.downloadedBytes = totalDl;
    record.speedBytesPerSec = speed;
    lastReportTime = now;
    lastReportBytes = totalDl;
    broadcast("download-progress", {
      id: record.id,
      downloadedBytes: totalDl,
      totalBytes: record.totalBytes,
      speedBytesPerSec: speed,
      status: "downloading",
      segments: segs.map((s) => ({
        index: s.index,
        start: s.start,
        end: s.end,
        downloaded: s.downloaded,
        status: s.status,
      })),
    });
    // Avoid blocking the event loop with synchronous disk writes 4×/sec
    if (now - lastSaveTime >= 2500) {
      saveState();
      lastSaveTime = now;
    }
  }, 250);

  // Reconcile disk bytes before resuming (handles hard reboot accurately)
  for (const seg of segs) {
    const p = segmentPath(record.destination, seg.index);
    const expectedLen = Math.max(0, seg.end - seg.start + 1);
    if (fs.existsSync(p)) {
      seg.downloaded = Math.min(fs.statSync(p).size, expectedLen);
      seg.status = seg.downloaded >= expectedLen ? "completed" : "pending";
    } else {
      seg.downloaded = 0;
      seg.status = "pending";
    }
  }

  try {
    await Promise.all(
      segs.map(async (seg) => {
        const p = segmentPath(record.destination, seg.index);
        const expectedLen = seg.end - seg.start + 1;
        let localDl = fs.existsSync(p) ? Math.min(fs.statSync(p).size, expectedLen) : 0;
        seg.downloaded = localDl;

        if (localDl >= expectedLen) {
          seg.status = "completed";
          return;
        }

        const startByte = seg.start + localDl;
        const headers = { Range: `bytes=${startByte}-${seg.end}` };
        if (record.etag) headers["If-Range"] = record.etag;
        else if (record.lastModified) headers["If-Range"] = record.lastModified;

        let { res } = await requestWithRedirects(record.url, {
          headers,
          trackSet: ctx.requests,
        });

        // If CDN rotated ETag across reboot and returned 200 for If-Range, retry chunk with bare Range
        if (res.statusCode === 200 && headers["If-Range"]) {
          res.resume();
          const retry = await requestWithRedirects(record.url, {
            headers: { Range: `bytes=${startByte}-${seg.end}` },
            trackSet: ctx.requests,
          });
          res = retry.res;
        }

        if (res.statusCode !== 206) {
          res.resume();
          throw new Error(`Server rejected range request (HTTP ${res.statusCode}).`);
        }

        seg.status = "downloading";
        await new Promise((resolve, reject) => {
          const out = fs.createWriteStream(p, {
            flags: localDl > 0 ? "a" : "w",
            highWaterMark: STREAM_BUFFER_BYTES,
          });
          res.on("data", async (chunk) => {
            if (ctx.aborted) {
              out.end();
              res.destroy();
              return resolve();
            }
            const left = expectedLen - localDl;
            const slice = chunk.length > left ? chunk.subarray(0, left) : chunk;
            if (!out.write(slice)) {
              res.pause();
              out.once("drain", () => res.resume());
            }
            localDl += slice.length;
            seg.downloaded = localDl;
            await applySpeedLimit(slice.length);
          });
          res.on("end", () => {
            out.end(() => {
              if (!ctx.aborted) seg.status = localDl >= expectedLen ? "completed" : "paused";
              resolve();
            });
          });
          res.on("error", (err) => {
            out.end();
            if (ctx.aborted) resolve();
            else reject(err);
          });
          out.on("error", reject);
        });
      })
    );
  } finally {
    clearInterval(reportTimer);
  }

  if (ctx.aborted) {
    record.status = "paused";
    record.speedBytesPerSec = 0;
    record.downloadedBytes = segs.reduce((sum, s) => sum + s.downloaded, 0);
    record.updatedAt = new Date().toISOString();
    saveState();
    emitUpdated(record.id);
    return;
  }

  // Merge all chunks sequentially into final path (atomic rename, zero overwrite!)
  const mergeTmp = `${record.destination}.zentra.part`;
  const out = fs.createWriteStream(mergeTmp, { highWaterMark: STREAM_BUFFER_BYTES });
  let merged = 0;
  for (const seg of segs) {
    const p = segmentPath(record.destination, seg.index);
    await new Promise((resolve, reject) => {
      const inp = fs.createReadStream(p, { highWaterMark: STREAM_BUFFER_BYTES });
      inp.on("data", (c) => {
        merged += c.length;
      });
      inp.pipe(out, { end: false });
      inp.on("end", resolve);
      inp.on("error", reject);
    });
  }
  await new Promise((resolve, reject) => {
    out.end(() => resolve());
    out.on("error", reject);
  });

  if (state.engineConfig.verifyContentLength !== false && record.totalBytes && merged !== record.totalBytes) {
    throw new Error(`Size mismatch: merged ${merged} bytes, expected ${record.totalBytes}.`);
  }

  const finalPath = resolveNonConflictingPath(record.destination);
  fs.renameSync(mergeTmp, finalPath);
  for (const seg of segs) {
    const p = segmentPath(record.destination, seg.index);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  delete state.segments[record.id];

  record.destination = finalPath;
  record.safeFilename = path.basename(finalPath);
  record.downloadedBytes = merged;
  record.totalBytes = record.totalBytes || merged;
  record.speedBytesPerSec = 0;
  record.status = "completed";
  record.updatedAt = new Date().toISOString();
  recordCompletedStat(record);
  saveState();
  emitUpdated(record.id);
}

async function runSingleStreamDownload(record, resume, ctx) {
  const partPath = `${record.destination}.zentra.part`;
  const existing = resume && fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
  const headers = {};
  const canResume = resume && existing > 0 && record.acceptsRanges;
  if (canResume) {
    headers.Range = `bytes=${existing}-`;
    if (record.etag) headers["If-Range"] = record.etag;
  }

  const { res } = await requestWithRedirects(record.url, {
    headers,
    trackSet: ctx.requests,
  });

  const status = res.statusCode || 0;
  if (status < 200 || status >= 300) {
    res.resume();
    throw new Error(`Server returned HTTP ${status}`);
  }

  const isPartial = status === 206 && canResume;
  let downloaded = isPartial ? existing : 0;
  if (res.headers["content-length"]) {
    const len = Number(res.headers["content-length"]);
    if (Number.isFinite(len)) {
      record.totalBytes = isPartial ? downloaded + len : len;
    }
  }
  record.acceptsRanges = String(res.headers["accept-ranges"] || "").toLowerCase() === "bytes" || isPartial;
  record.etag = res.headers["etag"] || record.etag;

  let lastEmit = Date.now();
  let lastSave = Date.now();
  let windowBytes = 0;

  await new Promise((resolve, reject) => {
    const out = fs.createWriteStream(partPath, {
      flags: isPartial ? "a" : "w",
      highWaterMark: STREAM_BUFFER_BYTES,
    });
    res.on("data", async (chunk) => {
      if (ctx.aborted) {
        out.end();
        res.destroy();
        return resolve();
      }
      if (!out.write(chunk)) {
        res.pause();
        out.once("drain", () => res.resume());
      }
      downloaded += chunk.length;
      windowBytes += chunk.length;
      record.downloadedBytes = downloaded;
      await applySpeedLimit(chunk.length);

      const now = Date.now();
      if (now - lastEmit >= 200) {
        const dt = Math.max(0.1, (now - lastEmit) / 1000);
        const speed = Math.round(windowBytes / dt);
        record.speedBytesPerSec = speed;
        broadcast("download-progress", {
          id: record.id,
          downloadedBytes: downloaded,
          totalBytes: record.totalBytes,
          speedBytesPerSec: speed,
          status: "downloading",
        });
        windowBytes = 0;
        lastEmit = now;
      }
      if (now - lastSave >= 2500) {
        saveState();
        lastSave = now;
      }
    });
    res.on("end", () => out.end(resolve));
    res.on("error", (err) => {
      out.end();
      if (ctx.aborted) resolve();
      else reject(err);
    });
    out.on("error", reject);
  });

  if (ctx.aborted) {
    record.status = "paused";
    record.speedBytesPerSec = 0;
    record.updatedAt = new Date().toISOString();
    saveState();
    emitUpdated(record.id);
    return;
  }

  if (state.engineConfig.verifyContentLength !== false && record.totalBytes && downloaded !== record.totalBytes) {
    throw new Error(`Size mismatch: downloaded ${downloaded} bytes, expected ${record.totalBytes}.`);
  }

  const finalPath = resolveNonConflictingPath(record.destination);
  fs.renameSync(partPath, finalPath);
  record.destination = finalPath;
  record.safeFilename = path.basename(finalPath);
  record.downloadedBytes = downloaded;
  record.totalBytes = record.totalBytes || downloaded;
  record.speedBytesPerSec = 0;
  record.status = "completed";
  record.updatedAt = new Date().toISOString();
  recordCompletedStat(record);
  saveState();
  emitUpdated(record.id);
}

// ---------- Real yt-dlp Media Format Check & Download ----------
function checkCommand(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 5000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve({ available: false, version: null });
      const firstLine = String(stdout || "").trim().split(/\r?\n/)[0] || null;
      resolve({ available: true, version: firstLine });
    });
  });
}

function classifyMediaError(raw) {
  const s = String(raw || "").toLowerCase();
  if (
    s.includes("not a bot") ||
    s.includes("sign in to confirm") ||
    s.includes("confirm you’re not a bot") ||
    s.includes("confirm you're not a bot") ||
    s.includes("captcha")
  ) {
    return {
      errorCode: "SITE_BLOCKED",
      errorMessage: "Can't download this video — the site asked for sign-in verification.",
    };
  }
  if (
    s.includes("private video") ||
    s.includes("video unavailable") ||
    s.includes("this video is unavailable") ||
    s.includes("has been removed") ||
    s.includes("deleted")
  ) {
    return {
      errorCode: "SITE_BLOCKED",
      errorMessage: "Can't download — this video is unavailable or private.",
    };
  }
  if (
    s.includes("age") ||
    s.includes("members-only") ||
    s.includes("members only") ||
    s.includes("sign in") ||
    s.includes("login required") ||
    s.includes("http error 403") ||
    s.includes("forbidden") ||
    s.includes("permission") ||
    s.includes("access denied")
  ) {
    return {
      errorCode: "SITE_BLOCKED",
      errorMessage: "Can't download — this site didn't allow permission to download this file.",
    };
  }
  if (
    s.includes("not available in your country") ||
    s.includes("blocked it") ||
    s.includes("geo")
  ) {
    return {
      errorCode: "SITE_BLOCKED",
      errorMessage: "Can't download — this video is restricted in your region.",
    };
  }
  if (
    s.includes("enoent") ||
    s.includes("not recognized") ||
    s.includes("not installed")
  ) {
    return {
      errorCode: "MEDIA_FAILED",
      errorMessage: "Media engine isn't available on this PC.",
    };
  }
  if (
    s.includes("timed out") ||
    s.includes("timeout") ||
    s.includes("enotfound") ||
    s.includes("getaddrinfo") ||
    s.includes("429") ||
    s.includes("503") ||
    s.includes("network")
  ) {
    return {
      errorCode: "MEDIA_FAILED",
      errorMessage: "Can't reach this link right now. Please try again shortly.",
    };
  }
  return {
    errorCode: "MEDIA_FAILED",
    errorMessage: "Can't download this link. Please check the URL or try another video.",
  };
}

function formatFriendlyMediaError(raw) {
  return classifyMediaError(raw).errorMessage;
}

function fetchMediaFormats(rawUrl) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = validateHttpUrl(rawUrl);
    } catch (err) {
      return resolve({ valid: false, formats: [], audioFormats: [], error: err.message });
    }
    execFile(
      "yt-dlp",
      ["-J", "--no-playlist", "--no-warnings", "--js-runtimes", "node", "--", parsed.toString()],
      { timeout: 30000, maxBuffer: 20 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) {
          return resolve({
            valid: false,
            formats: [],
            audioFormats: [],
            error: formatFriendlyMediaError(stderr || err.message),
          });
        }
        try {
          const json = JSON.parse(stdout);
          const duration = Number(json.duration) || 0;
          const allFormats = json.formats || [];

          // Pick best audio size estimate for merging into video-only streams
          let bestAudioSize = 0;
          for (const f of allFormats) {
            const hasV = f.vcodec && f.vcodec !== "none";
            const hasA = f.acodec && f.acodec !== "none";
            if (!hasV && hasA) {
              const sz = f.filesize || f.filesize_approx || (duration && f.abr ? Math.round((f.abr * 1000 / 8) * duration) : 0);
              if (sz > bestAudioSize) bestAudioSize = sz;
            }
          }

          // Deduplicate video resolutions by (height + fps bucket) keeping best size/codec
          const videoMap = new Map();
          const audioList = [];

          for (const f of allFormats) {
            const hasVideo = f.vcodec && f.vcodec !== "none";
            const hasAudio = f.acodec && f.acodec !== "none";
            const height = f.height || null;
            const fps = f.fps ? Math.round(f.fps) : null;
            const ext = f.ext || "mp4";
            const rawSize =
              f.filesize ||
              f.filesize_approx ||
              (duration && f.tbr ? Math.round((f.tbr * 1000 / 8) * duration) : null);

            if (hasVideo && height) {
              const is60 = fps && fps >= 50;
              const key = `${height}-${is60 ? "60" : "30"}`;
              const totalEst = hasAudio ? rawSize : rawSize ? rawSize + bestAudioSize : null;
              const qualityLabel =
                height >= 4320
                  ? `8K (${height}p${is60 ? " 60fps" : ""})`
                  : height >= 2160
                    ? `4K (${height}p${is60 ? " 60fps" : ""})`
                    : height >= 1440
                      ? `2K (${height}p${is60 ? " 60fps" : ""})`
                      : `${height}p${is60 ? " 60fps" : ""}`;

              const existing = videoMap.get(key);
              const score = (ext === "mp4" ? 10 : 0) + (hasAudio ? 5 : 0) + (totalEst ? 2 : 0);
              if (!existing || score > existing._score) {
                videoMap.set(key, {
                  formatId: hasAudio
                    ? f.format_id
                    : `${f.format_id}+bestaudio[ext=m4a]/${f.format_id}+bestaudio/bestvideo[height<=${height}]+bestaudio/best`,
                  ext: "mp4",
                  label: qualityLabel,
                  height,
                  fps,
                  filesize: totalEst,
                  hasVideo: true,
                  hasAudio: true,
                  _score: score,
                });
              }
            } else if (!hasVideo && hasAudio) {
              const abr = f.abr ? Math.round(f.abr) : null;
              audioList.push({
                formatId: f.format_id,
                ext: ext === "webm" ? "mp3" : ext,
                label: abr ? `${ext.toUpperCase()} · ${abr} kbps` : `${ext.toUpperCase()} Audio`,
                abr: abr || 0,
                height: null,
                fps: null,
                filesize: rawSize,
                hasVideo: false,
                hasAudio: true,
              });
            }
          }

          const formats = Array.from(videoMap.values())
            .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.fps || 0) - (a.fps || 0))
            .map(({ _score, ...rest }) => rest);

          // Deduplicate audio by bitrate/ext and always offer crisp MP3 Best with cover art
          audioList.sort((a, b) => (b.abr || 0) - (a.abr || 0));
          const uniqueAudio = [];
          const seenAudio = new Set();
          for (const a of audioList) {
            const k = `${a.ext}-${Math.round((a.abr || 0) / 32)}`;
            if (!seenAudio.has(k)) {
              seenAudio.add(k);
              uniqueAudio.push(a);
            }
          }
          if (uniqueAudio.length > 0 && !uniqueAudio.some((a) => a.label.includes("MP3"))) {
            uniqueAudio.unshift({
              formatId: "bestaudio/best",
              ext: "mp3",
              label: "MP3 Best · Cover Art",
              height: null,
              fps: null,
              filesize: uniqueAudio[0].filesize || bestAudioSize || null,
              hasVideo: false,
              hasAudio: true,
            });
          }

          resolve({
            valid: true,
            title: json.title ? sanitizeFilename(json.title) : null,
            artist: json.uploader || json.channel || json.artist || null,
            thumbnail: json.thumbnail || null,
            host: parsed.host,
            durationSec: duration || null,
            formats: formats.slice(0, 40),
            audioFormats: uniqueAudio.slice(0, 12),
            error: null,
          });
        } catch {
          resolve({
            valid: false,
            formats: [],
            audioFormats: [],
            error: "Can't read video details right now. Please try again.",
          });
        }
      }
    );
  });
}

function isMediaPageUrl(rawUrl) {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return (
      h === "youtu.be" ||
      h.endsWith("youtube.com") ||
      h.endsWith("vimeo.com") ||
      h.endsWith("dailymotion.com") ||
      h.endsWith("tiktok.com") ||
      h.endsWith("instagram.com") ||
      h.endsWith("facebook.com") ||
      h.endsWith("fb.watch") ||
      h.endsWith("twitter.com") ||
      h.endsWith("x.com") ||
      h.endsWith("soundcloud.com") ||
      h.endsWith("reddit.com") ||
      h.endsWith("redd.it") ||
      h.endsWith("twitch.tv") ||
      h.endsWith("bilibili.com") ||
      h.endsWith("rumble.com") ||
      h.endsWith("threads.net") ||
      h.endsWith("bandcamp.com") ||
      h.endsWith("mixcloud.com") ||
      h.endsWith("kick.com") ||
      h.endsWith("streamable.com")
    );
  } catch {
    return false;
  }
}

function normalizeClipTime(raw) {
  const s = String(raw || "").trim();
  if (!s) return null;
  if (!/^\d{1,2}(:\d{1,2}){0,2}$/.test(s)) return null;
  const parts = s.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 1) return String(parts[0]);
  if (parts.length === 2) return `${String(parts[0]).padStart(2, "0")}:${String(parts[1]).padStart(2, "0")}`;
  return `${String(parts[0]).padStart(2, "0")}:${String(parts[1]).padStart(2, "0")}:${String(parts[2]).padStart(2, "0")}`;
}

function runMediaDownload(record, formatId) {
  const ctx = { aborted: false, requests: new Set(), proc: null };
  activeTasks.set(record.id, ctx);
  record.status = "downloading";
  record.errorCode = null;
  record.errorMessage = null;
  record.updatedAt = new Date().toISOString();
  saveState();
  emitUpdated(record.id);

  const ext = path.extname(record.destination).toLowerCase().replace(/^\./, "");
  const audioExts = new Set(["mp3", "m4a", "opus", "flac", "wav"]);
  const isAudio = record.category === "music" || audioExts.has(ext);
  const chosenAudioFmt = audioExts.has(String(record.audioFormat || "").toLowerCase())
    ? String(record.audioFormat).toLowerCase()
    : audioExts.has(ext)
      ? ext
      : "mp3";

  // Emit immediate "connecting" status so UI never flashes Unknown / full green bar
  record.status = "downloading";
  broadcast("download-progress", {
    id: record.id,
    downloadedBytes: 0,
    totalBytes: record.totalBytes || null,
    speedBytesPerSec: 0,
    status: "downloading",
  });

  const outBase = record.destination.replace(/\.[^.\\/]+$/, "");
  const outputTemplate = isAudio ? `${outBase}.%(ext)s` : record.destination;

  const args = [
    "--no-playlist",
    "--continue",
    "--newline",
    "--no-warnings",
    "--js-runtimes",
    "node",
    "--progress-template",
    "download:ZENTRA|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s",
    "-o",
    outputTemplate,
  ];

  // Optional "Only a part" clip range (validated strictly as HH:MM:SS)
  const clipStart = normalizeClipTime(record.clipStart);
  const clipEnd = normalizeClipTime(record.clipEnd);
  if (clipStart || clipEnd) {
    args.push("--download-sections", `*${clipStart || "00:00"}-${clipEnd || "inf"}`);
    args.push("--force-keyframes-at-cuts");
  }

  if (isAudio) {
    // Match clean Python FFmpegExtractAudio setup (320 kbps MP3 + cover art thumbnail)
    args.push(
      "-x",
      "--audio-format",
      chosenAudioFmt,
      "--audio-quality",
      chosenAudioFmt === "mp3" ? "320K" : "0",
      "--embed-metadata",
      "--embed-thumbnail",
      "--convert-thumbnails",
      "jpg"
    );
    args.push("-f", formatId || "bestaudio/best");
  } else {
    args.push("-f", formatId || "bestvideo+bestaudio/best");
    args.push("--merge-output-format", "mp4");
  }
  args.push("--", record.url);

  const proc = spawn("yt-dlp", args, { windowsHide: true });
  ctx.proc = proc;

  let buffer = "";
  let stderrBuf = "";
  let stdoutErr = "";
  proc.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      if (line.startsWith("ERROR:")) {
        stdoutErr = line;
        continue;
      }
      if (!line.startsWith("ZENTRA|")) continue;
      const parts = line.split("|");
      const dl = Number(parts[1]) || 0;
      const tot = Number(parts[2]) || Number(parts[3]) || null;
      const spd = Number(parts[4]) || 0;
      record.downloadedBytes = Math.round(dl);
      if (tot) record.totalBytes = Math.round(tot);
      record.speedBytesPerSec = Math.round(spd);
      broadcast("download-progress", {
        id: record.id,
        downloadedBytes: record.downloadedBytes,
        totalBytes: record.totalBytes,
        speedBytesPerSec: record.speedBytesPerSec,
        status: "downloading",
      });
    }
  });

  proc.stderr.on("data", (chunk) => {
    stderrBuf += chunk.toString("utf8");
    if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
  });

  proc.on("error", (err) => {
    activeTasks.delete(record.id);
    record.status = "failed";
    record.speedBytesPerSec = 0;
    record.errorCode = "MEDIA_FAILED";
    record.errorMessage = formatFriendlyMediaError(err.message);
    record.updatedAt = new Date().toISOString();
    saveState();
    emitUpdated(record.id);
  });

  proc.on("close", (code) => {
    if (!activeTasks.has(record.id)) return;
    activeTasks.delete(record.id);
    if (ctx.aborted) {
      record.status = "paused";
      record.speedBytesPerSec = 0;
    } else if (code === 0) {
      let resolvedPath = record.destination;
      if (!fs.existsSync(resolvedPath)) {
        const expectedAudio = `${outBase}.${chosenAudioFmt}`;
        const expectedMp4 = `${outBase}.mp4`;
        if (isAudio && fs.existsSync(expectedAudio)) resolvedPath = expectedAudio;
        else if (!isAudio && fs.existsSync(expectedMp4)) resolvedPath = expectedMp4;
      }
      record.destination = resolvedPath;
      record.safeFilename = path.basename(resolvedPath);
      const size = fs.existsSync(resolvedPath)
        ? fs.statSync(resolvedPath).size
        : record.downloadedBytes;
      record.downloadedBytes = size;
      record.totalBytes = size;
      record.speedBytesPerSec = 0;
      record.status = "completed";
      record.updatedAt = new Date().toISOString();
      recordCompletedStat(record);
      // Safely open media file when explicitly requested by user
      if (record.openWhenFinished && fs.existsSync(record.destination)) {
        const safeMedia = new Set([".mp4", ".mkv", ".mov", ".webm", ".mp3", ".m4a", ".opus", ".flac", ".wav"]);
        if (safeMedia.has(path.extname(record.destination).toLowerCase())) {
          if (process.platform === "win32") {
            spawn("cmd.exe", ["/c", "start", "", record.destination], { detached: true, stdio: "ignore" }).unref();
          } else if (process.platform === "darwin") {
            spawn("open", [record.destination], { detached: true, stdio: "ignore" }).unref();
          } else {
            spawn("xdg-open", [record.destination], { detached: true, stdio: "ignore" }).unref();
          }
        }
      }
    } else {
      const rawErr = (stderrBuf || stdoutErr || `exit ${code}`).trim();
      console.error("[Zentra Media Error]", record.url, "->", rawErr.split(/\r?\n/)[0]);
      const classified = classifyMediaError(rawErr);
      record.status = "failed";
      record.speedBytesPerSec = 0;
      record.errorCode = classified.errorCode;
      record.errorMessage = classified.errorMessage;
    }
    record.updatedAt = new Date().toISOString();
    saveState();
    emitUpdated(record.id);
  });
}

// ---------- REST Router ----------
function setCors(req, res) {
  const origin = req.headers.origin || "";
  if (
    origin.startsWith("http://localhost:") ||
    origin.startsWith("http://127.0.0.1:") ||
    origin.startsWith("chrome-extension://") ||
    origin.startsWith("edge-extension://") ||
    !origin
  ) {
    res.setHeader("Access-Control-Allow-Origin", origin || "*");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,DELETE,OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (c) => {
      body += c.toString("utf8");
      if (body.length > 2 * 1024 * 1024) reject(new Error("Payload too large."));
    });
    req.on("end", () => {
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (err) {
        reject(new Error(`Invalid JSON: ${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  setCors(req, res);
  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  const parsedUrl = new URL(req.url || "/", `http://${HOST}:${PORT}`);
  const pathname = parsedUrl.pathname;

  try {
    // Live SSE event stream
    if (pathname === "/api/events" && req.method === "GET") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(": connected\n\n");
      sseClients.add(res);
      req.on("close", () => sseClients.delete(res));
      return;
    }

    if (pathname === "/api/platform" && req.method === "GET") {
      const zentraRoot = getZentraRootDir();
      ensureSmartFolders(zentraRoot);
      const [ytdlp, ffmpeg] = await Promise.all([
        checkCommand("yt-dlp", ["--version"]),
        checkCommand("ffmpeg", ["-version"]),
      ]);
      return sendJson(res, 200, {
        os: process.platform,
        arch: process.arch,
        defaultDownloadDir: zentraRoot,
        appVersion: "0.3.0",
        phase: "local-real-engine",
        ytdlpAvailable: ytdlp.available,
        ytdlpVersion: ytdlp.version,
        ffmpegAvailable: ffmpeg.available,
        ffmpegVersion: ffmpeg.version,
      });
    }

    if (pathname === "/api/disk" && req.method === "GET") {
      return sendJson(res, 200, getDiskSpace(parsedUrl.searchParams.get("path")));
    }

    if (pathname === "/api/cpu" && req.method === "GET") {
      return sendJson(res, 200, getCpuUsage());
    }

    if (pathname === "/api/stats" && req.method === "GET") {
      return sendJson(res, 200, buildStatsReport());
    }

    if (pathname === "/api/stats" && req.method === "DELETE") {
      state.statsHistory = [];
      saveState();
      return sendJson(res, 200, buildStatsReport());
    }

    if (pathname === "/api/downloads" && req.method === "GET") {
      return sendJson(res, 200, state.downloads);
    }

    if (pathname === "/api/probe" && req.method === "POST") {
      const body = await readJsonBody(req);
      const info = await probeUrl(body.url);
      return sendJson(res, 200, info);
    }

    if (pathname === "/api/downloads" && req.method === "POST") {
      const body = await readJsonBody(req);
      const parsed = validateHttpUrl(body.url);
      const safeName = sanitizeFilename(body.filename || extractFilenameFromUrl(parsed));
      const rootDir = body.folder && String(body.folder).trim()
        ? String(body.folder).trim()
        : getZentraRootDir();
      const category = body.category || detectCategoryFromFilename(safeName);
      const smartSort = body.smartSort !== false;
      const targetDir = smartSort
        ? path.join(rootDir, smartFolderName(category))
        : rootDir;
      fs.mkdirSync(targetDir, { recursive: true });
      const finalDest = resolveNonConflictingPath(path.join(targetDir, safeName));
      const now = new Date().toISOString();
      const schedMs = body.scheduledAt ? Date.parse(String(body.scheduledAt)) : NaN;
      const isScheduled = !body.startPaused && Number.isFinite(schedMs) && schedMs > Date.now() + 2000;

      const record = {
        id: crypto.randomUUID(),
        url: parsed.toString(),
        host: parsed.host,
        safeFilename: path.basename(finalDest),
        destination: finalDest,
        tempPath: `${finalDest}.zentra.part`,
        category,
        status: body.startPaused ? "paused" : isScheduled ? "scheduled" : "queued",
        totalBytes: body.totalBytes || null,
        downloadedBytes: 0,
        speedBytesPerSec: 0,
        acceptsRanges: Boolean(body.acceptsRanges),
        etag: body.etag || null,
        lastModified: body.lastModified || null,
        contentType: body.contentType || null,
        priority: "normal",
        queuePosition: state.downloads.length + 1,
        scheduledAt: isScheduled ? new Date(schedMs).toISOString() : null,
        formatId: body.formatId || null,
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };

      state.downloads.unshift(record);
      saveState();
      emitUpdated(record.id);
      if (!body.startPaused && !isScheduled) {
        pumpQueue();
      }
      return sendJson(res, 201, record);
    }

    if (pathname === "/api/downloads/pause-all" && req.method === "POST") {
      let count = 0;
      for (const [, ctx] of activeTasks) {
        ctx.aborted = true;
        for (const r of ctx.requests) r.destroy();
        if (ctx.proc) ctx.proc.kill();
        count++;
      }
      return sendJson(res, 200, { paused: count });
    }

    const dlAction = /^\/api\/downloads\/([^/]+)\/(pause|resume|redownload)$/.exec(pathname);
    if (dlAction && req.method === "POST") {
      const id = decodeURIComponent(dlAction[1]);
      const action = dlAction[2];
      const rec = state.downloads.find((d) => d.id === id);
      if (!rec) return sendJson(res, 404, { error: "Download not found." });
      if (action === "pause") {
        const ctx = activeTasks.get(id);
        if (ctx) {
          ctx.aborted = true;
          for (const r of ctx.requests) r.destroy();
          if (ctx.proc) ctx.proc.kill();
        } else if (rec.status !== "completed") {
          rec.status = "paused";
          rec.speedBytesPerSec = 0;
          saveState();
          emitUpdated(id);
        }
        return sendJson(res, 200, rec);
      }
      if (action === "resume" && rec.status !== "completed") {
        if (isMediaPageUrl(rec.url)) runMediaDownload(rec, rec.formatId || "");
        else runDownload(rec, true);
        return sendJson(res, 200, rec);
      }
      if (action === "redownload") {
        const ctx = activeTasks.get(id);
        if (ctx) {
          ctx.aborted = true;
          for (const r of ctx.requests) r.destroy();
          if (ctx.proc) ctx.proc.kill();
        }
        rec.downloadedBytes = 0;
        rec.speedBytesPerSec = 0;
        rec.errorCode = null;
        rec.errorMessage = null;
        delete state.segments[id];
        if (isMediaPageUrl(rec.url)) runMediaDownload(rec, rec.formatId || "");
        else runDownload(rec, false);
        return sendJson(res, 200, rec);
      }
      return sendJson(res, 200, rec);
    }

    const dlItem = /^\/api\/downloads\/([^/]+)$/.exec(pathname);
    if (dlItem && req.method === "DELETE") {
      const id = decodeURIComponent(dlItem[1]);
      const deleteFiles = parsedUrl.searchParams.get("deleteFiles") === "true";
      const rec = state.downloads.find((d) => d.id === id);
      const ctx = activeTasks.get(id);
      if (ctx) {
        ctx.aborted = true;
        for (const r of ctx.requests) r.destroy();
        if (ctx.proc) ctx.proc.kill();
      }
      if (rec && (deleteFiles || state.engineConfig.cleanTempOnCancel)) {
        const segs = state.segments[id] || [];
        for (const s of segs) {
          const sp = segmentPath(rec.destination, s.index);
          try { if (fs.existsSync(sp)) fs.unlinkSync(sp); } catch {}
        }
        try { if (rec.tempPath && fs.existsSync(rec.tempPath)) fs.unlinkSync(rec.tempPath); } catch {}
      }
      if (deleteFiles && rec) {
        try { if (rec.destination && fs.existsSync(rec.destination)) fs.unlinkSync(rec.destination); } catch {}
      }
      state.downloads = state.downloads.filter((d) => d.id !== id);
      delete state.segments[id];
      saveState();
      return sendJson(res, 200, { ok: true, deletedFiles: deleteFiles });
    }

    if (dlItem && req.method === "PATCH") {
      const id = decodeURIComponent(dlItem[1]);
      const body = await readJsonBody(req);
      const rec = state.downloads.find((d) => d.id === id);
      if (!rec) return sendJson(res, 404, { error: "Not found." });
      if (body.category) rec.category = body.category;
      if (body.priority) rec.priority = body.priority;
      rec.updatedAt = new Date().toISOString();
      saveState();
      return sendJson(res, 200, rec);
    }

    if (pathname === "/api/queue/order" && req.method === "POST") {
      const body = await readJsonBody(req);
      if (Array.isArray(body.orderedIds)) {
        body.orderedIds.forEach((id, i) => {
          const rec = state.downloads.find((d) => d.id === id);
          if (rec) rec.queuePosition = i + 1;
        });
        saveState();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/settings" && req.method === "GET") {
      return sendJson(res, 200, state.settings);
    }

    if (pathname === "/api/capture-config" && req.method === "GET") {
      const s = state.settings || {};
      return sendJson(res, 200, {
        enabled: s.browserIntegrationEnabled !== false,
        interceptAll: s.interceptAllFileTypes !== false,
        fileTypes:
          typeof s.interceptFileTypes === "string" && s.interceptFileTypes.trim()
            ? s.interceptFileTypes
            : "exe,msi,dmg,pkg,apk,zip,rar,7z,tar,gz,pdf,doc,docx,ppt,pptx,xls,xlsx,mp4,mkv,avi,mov,webm,mp3,wav,flac,m4a,jpg,jpeg,png,webp,gif,svg,bin,iso,gguf,safetensors,pt,onnx",
      });
    }

    if (pathname === "/api/settings" && req.method === "POST") {
      const body = await readJsonBody(req);
      state.settings = body;
      state.engineConfig = {
        connectionsPerDownload: Math.max(1, Math.min(16, Number(body.connectionsPerDownload) || 12)),
        maxConcurrentDownloads: Math.max(1, Math.min(8, Number(body.maxConcurrentDownloads) || 3)),
        globalSpeedLimitKbps: Math.max(0, Number(body.globalSpeedLimitKbps) || 0),
        maxRetries: Number.isFinite(Number(body.maxRetries)) ? Math.max(0, Math.min(10, Number(body.maxRetries))) : 3,
        requestTimeoutSec: Math.max(5, Math.min(180, Number(body.requestTimeoutSec) || 30)),
        verifyContentLength: body.verifyContentLength !== false,
        cleanTempOnCancel: Boolean(body.cleanTempOnCancel),
      };
      saveState();
      pumpQueue();
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/open-file" && req.method === "POST") {
      const body = await readJsonBody(req);
      const target = String(body.path || "");
      if (!target || !fs.existsSync(target)) {
        return sendJson(res, 404, { error: "File does not exist on disk." });
      }
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", target], { detached: true, stdio: "ignore" }).unref();
      } else if (process.platform === "darwin") {
        spawn("open", [target], { detached: true, stdio: "ignore" }).unref();
      } else {
        spawn("xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/open-folder" && req.method === "POST") {
      const body = await readJsonBody(req);
      const target = String(body.path || getZentraRootDir());
      if (process.platform === "win32") {
        if (fs.existsSync(target) && fs.statSync(target).isFile()) {
          spawn("explorer.exe", ["/select,", target], { detached: true, stdio: "ignore" }).unref();
        } else {
          const dir = fs.existsSync(target) ? target : path.dirname(target);
          spawn("explorer.exe", [dir], { detached: true, stdio: "ignore" }).unref();
        }
      } else if (process.platform === "darwin") {
        spawn("open", [fs.existsSync(target) ? "-R" : "", target].filter(Boolean), { detached: true }).unref();
      } else {
        const dir = fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : path.dirname(target);
        spawn("xdg-open", [dir], { detached: true }).unref();
      }
      return sendJson(res, 200, { ok: true });
    }

    if (pathname === "/api/media/formats" && req.method === "GET") {
      const targetUrl = parsedUrl.searchParams.get("url") || "";
      const info = await fetchMediaFormats(targetUrl);
      return sendJson(res, 200, info);
    }

    if (pathname === "/api/media/download" && req.method === "POST") {
      const body = await readJsonBody(req);
      const parsed = validateHttpUrl(body.url);
      const safeName = sanitizeFilename(body.filename || "media.mp4");
      const rootDir = body.folder && String(body.folder).trim()
        ? String(body.folder).trim()
        : getZentraRootDir();
      const category = body.category || detectCategoryFromFilename(safeName);
      const smartSort = body.smartSort !== false;
      const targetDir = smartSort
        ? path.join(rootDir, smartFolderName(category))
        : rootDir;
      fs.mkdirSync(targetDir, { recursive: true });
      const finalDest = resolveNonConflictingPath(path.join(targetDir, safeName));
      const now = new Date().toISOString();

      const record = {
        id: crypto.randomUUID(),
        url: parsed.toString(),
        host: parsed.host,
        safeFilename: path.basename(finalDest),
        destination: finalDest,
        tempPath: `${finalDest}.part`,
        category,
        status: body.startPaused ? "paused" : "queued",
        totalBytes: null,
        downloadedBytes: 0,
        speedBytesPerSec: 0,
        acceptsRanges: false,
        etag: null,
        lastModified: null,
        contentType: null,
        priority: "normal",
        queuePosition: state.downloads.length + 1,
        scheduledAt: null,
        errorCode: null,
        errorMessage: null,
        createdAt: now,
        updatedAt: now,
      };
      record.totalBytes = body.totalBytes || null;
      record.downloadedBytes = 0;
      record.speedBytesPerSec = 0;
      record.formatId = body.formatId || null;
      record.audioFormat = body.audioFormat || null;
      record.clipStart = body.clipStart || null;
      record.clipEnd = body.clipEnd || null;
      record.openWhenFinished = Boolean(body.openWhenFinished);
      state.downloads.unshift(record);
      saveState();
      emitUpdated(record.id);
      if (!body.startPaused) {
        pumpQueue();
      }
      return sendJson(res, 201, record);
    }

    // Direct Chrome/Edge extension bridge endpoint — responds IMMEDIATELY (<20ms)
    // so the browser cancels its built-in download before wasting bytes!
    if (pathname === "/api/bridge/request" && req.method === "POST") {
      const body = await readJsonBody(req);
      const parsed = validateHttpUrl(body.url);
      const finalUrl = parsed.toString();
      const host = parsed.host;
      const filename = body.filename ? sanitizeFilename(body.filename) : extractFilenameFromUrl(parsed);
      const estimatedBytes = body.estimatedBytes || null;
      const category = body.category || detectCategoryFromFilename(filename);
      const qualityLabel = body.qualityLabel || "Direct file";

      const payload = {
        url: finalUrl,
        host,
        filename,
        qualityLabel,
        formatId: body.formatId || "",
        ext: body.ext || path.extname(filename).replace(/^\./, ""),
        category,
        estimatedBytes,
        source: body.source || "youtube-overlay",
        isMedia: Boolean(body.isMedia),
      };
      broadcast("bridge-download-request", payload);
      return sendJson(res, 200, { ok: true, payload });
    }

    return sendJson(res, 404, { error: "Endpoint not found." });
  } catch (err) {
    return sendJson(res, 400, { error: err.message || String(err) });
  }
});

loadState();

// Real time-based Scheduler ticker (checks every 5s and auto-starts due downloads)
setInterval(() => {
  const nowMs = Date.now();
  for (const record of state.downloads) {
    if (record.status !== "scheduled" || !record.scheduledAt) continue;
    if (activeTasks.has(record.id)) continue;
    const dueMs = Date.parse(record.scheduledAt);
    if (!Number.isFinite(dueMs) || dueMs > nowMs) continue;
    record.scheduledAt = null;
    record.updatedAt = new Date().toISOString();
    saveState();
    if (record.formatId || isMediaPageUrl(record.url)) {
      if (!path.extname(record.destination)) {
        record.destination = `${record.destination}.mp4`;
        record.safeFilename = path.basename(record.destination);
      }
      runMediaDownload(record, record.formatId || "");
    } else {
      runDownload(record, false);
    }
  }
}, 5000);

function gracefulShutdown() {
  for (const [, ctx] of activeTasks) {
    ctx.aborted = true;
    for (const r of ctx.requests) {
      try { r.destroy(); } catch {}
    }
    if (ctx.proc) {
      try { ctx.proc.kill(); } catch {}
    }
  }
  for (const d of state.downloads) {
    if (d.status === "downloading") {
      d.status = "paused";
      d.speedBytesPerSec = 0;
      reconcileRecordBytesFromDisk(d);
    }
  }
  saveState();
  process.exit(0);
}

process.on("SIGINT", gracefulShutdown);
process.on("SIGTERM", gracefulShutdown);
process.on("SIGHUP", gracefulShutdown);

server.on("error", (err) => {
  if (err && err.code === "EADDRINUSE") {
    console.log(`Zentra Local Engine is already running on http://${HOST}:${PORT}`);
    process.exit(0);
  }
  console.error("Zentra Local Engine error:", err.message || err);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Zentra Local Engine listening on http://${HOST}:${PORT}`);
  console.log(`Downloads root: ${getZentraRootDir()}`);
});
