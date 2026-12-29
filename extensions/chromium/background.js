// Zentra Chromium Extension — Background Service Worker (Manifest V3)
//
// Least-privilege privacy model:
// - Never reads browsing history, page contents, passwords, or cookies.
// - Accepts HTTP/HTTPS URLs only; rejects file:, javascript:, data:, and loopback.
// - Hands off downloads to the local Zentra Native Messaging host (`app.zentra.desktop`).

const NATIVE_HOST_NAME = "app.zentra.desktop";
const LOCAL_SERVER_URL = "http://127.0.0.1:49322";
const CONTEXT_PARENT_ID = "zentra-menu-root";
const CONTEXT_MENU_ID = "zentra-send-link";
const CONTEXT_PAGE_VIDEO_ID = "zentra-page-video";
const CONTEXT_ALL_IMAGES_ID = "zentra-all-images";
const CONTEXT_ALL_VIDEOS_ID = "zentra-all-videos";
const CONTEXT_ALL_LINKS_ID = "zentra-all-links";
const CONTEXT_TOGGLE_CAPTURE_ID = "zentra-toggle-capture";

const DEFAULT_PREFS = {
  autoCapture: true, // IDM-style automatic capture ON by default (images, installers, docs, models, etc.)
  lastStatus: "Ready to capture downloads",
  lastError: "",
};

let captureConfigCache = {
  fetchedAt: 0,
  config: {
    enabled: true,
    interceptAll: true,
    fileTypes: "",
  },
};

function detectExtFromItem(url, filename, mime) {
  const fromName = String(filename || "").split(/[/\\]/).pop() || "";
  if (fromName.includes(".")) return fromName.split(".").pop().toLowerCase();
  try {
    const p = new URL(url).pathname.split("/").pop() || "";
    if (p.includes(".")) return p.split(".").pop().toLowerCase();
  } catch {}
  const m = String(mime || "").split(";")[0].trim().toLowerCase();
  if (m === "image/png") return "png";
  if (m === "image/jpeg" || m === "image/jpg") return "jpg";
  if (m === "image/webp") return "webp";
  if (m === "image/gif") return "gif";
  if (m === "application/pdf") return "pdf";
  if (m === "video/mp4") return "mp4";
  if (m === "audio/mpeg") return "mp3";
  if (m === "application/zip") return "zip";
  return "";
}

async function getLiveCaptureConfig() {
  const now = Date.now();
  if (now - captureConfigCache.fetchedAt < 5000) return captureConfigCache.config;
  const res = await sendToLocalServer("/api/capture-config", null, "GET");
  if (res.ok && res.response) {
    captureConfigCache = {
      fetchedAt: now,
      config: {
        enabled: res.response.enabled !== false,
        interceptAll: res.response.interceptAll !== false,
        fileTypes: String(res.response.fileTypes || ""),
      },
    };
  }
  return captureConfigCache.config;
}

function shouldInterceptDownload(downloadItem, cfg) {
  if (!cfg.enabled) return false;
  if (cfg.interceptAll) return true;
  const allowed = new Set(
    cfg.fileTypes
      .split(",")
      .map((s) => s.trim().toLowerCase().replace(/^\./, ""))
      .filter(Boolean)
  );
  if (allowed.size === 0) return true;
  const url = downloadItem.finalUrl || downloadItem.url;
  const ext = detectExtFromItem(url, downloadItem.filename, downloadItem.mime);
  return Boolean(ext && allowed.has(ext));
}

function focusZentraTab() {
  try {
    chrome.tabs.query({ url: "http://localhost:1420/*" }, (tabs) => {
      if (chrome.runtime.lastError || !tabs || tabs.length === 0) return;
      const tab = tabs[0];
      if (tab.id !== undefined) chrome.tabs.update(tab.id, { active: true });
      if (tab.windowId !== undefined) chrome.windows.update(tab.windowId, { focused: true });
    });
  } catch {
    // Ignore if browser forbids focusing
  }
}

function isSafeHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]") {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function getPrefs() {
  return new Promise((resolve) => {
    chrome.storage.local.get(DEFAULT_PREFS, (items) => resolve(items));
  });
}

function savePrefs(patch) {
  return new Promise((resolve) => {
    chrome.storage.local.set(patch, () => resolve());
  });
}

async function sendToLocalServer(endpoint, payload, method = "POST") {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), method === "GET" ? 32000 : 10000);
    const res = await fetch(`${LOCAL_SERVER_URL}${endpoint}`, {
      method,
      headers: method === "POST" ? { "Content-Type": "application/json" } : undefined,
      body: method === "POST" ? JSON.stringify(payload) : undefined,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return { ok: false, error: `Local engine HTTP ${res.status}` };
    const data = await res.json();
    return { ok: true, response: data };
  } catch {
    return { ok: false, error: "Local engine offline" };
  }
}

async function sendToNativeHost(payload) {
  // 1. Try running local real Node.js engine directly (works immediately without .exe!)
  if (payload.type === "PING") {
    const local = await sendToLocalServer("/api/platform", null, "GET");
    if (local.ok) return local;
  } else if (payload.type === "FETCH_FORMATS") {
    const local = await sendToLocalServer(
      `/api/media/formats?url=${encodeURIComponent(payload.url)}`,
      null,
      "GET"
    );
    if (local.ok && local.response && local.response.valid) return local;
  } else if (payload.type === "ADD_DOWNLOAD" || payload.type === "CONFIRM_MEDIA_DOWNLOAD") {
    const local = await sendToLocalServer("/api/bridge/request", {
      ...payload,
      isMedia: payload.type === "CONFIRM_MEDIA_DOWNLOAD",
    });
    if (local.ok) return local;
  }

  // 2. Fall back to Native Messaging stdio bridge (compiled Tauri zentra.exe)
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, payload, (response) => {
        const err = chrome.runtime.lastError;
        if (err) {
          resolve({
            ok: false,
            error: "Open Zentra app first so it can receive downloads.",
          });
          return;
        }
        resolve({ ok: true, response });
      });
    } catch (e) {
      resolve({ ok: false, error: String(e) });
    }
  });
}

async function handoffUrl(rawUrl, suggestedFilename = "") {
  if (!isSafeHttpUrl(rawUrl)) {
    const msg = "Blocked unsupported URL. Only HTTP/HTTPS links are allowed.";
    await savePrefs({ lastStatus: "Blocked", lastError: msg });
    return { ok: false, error: msg };
  }

  const parsed = new URL(rawUrl);
  const payload = {
    type: "ADD_DOWNLOAD",
    version: "0.2.0",
    url: parsed.toString(),
    host: parsed.host,
    filename: suggestedFilename || "",
    source: "chromium-extension",
    requestedAt: new Date().toISOString(),
  };

  const result = await sendToNativeHost(payload);
  if (result.ok) {
    await savePrefs({
      lastStatus: "Sent to Zentra",
      lastError: "",
    });
  } else {
    await savePrefs({
      lastStatus: "Zentra desktop bridge not registered",
      lastError: result.error,
    });
  }
  return result;
}

function buildContextMenus(autoCaptureEnabled = true) {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_PARENT_ID,
      title: "Zentra Download Manager",
      contexts: ["page", "link", "image", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      parentId: CONTEXT_PARENT_ID,
      title: "Download with Zentra",
      contexts: ["link", "image", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_PAGE_VIDEO_ID,
      parentId: CONTEXT_PARENT_ID,
      title: "Download this page video (Auto max)",
      contexts: ["page", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: "zentra-sep-batch",
      parentId: CONTEXT_PARENT_ID,
      type: "separator",
      contexts: ["page", "link", "image", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_ALL_IMAGES_ID,
      parentId: CONTEXT_PARENT_ID,
      title: "Download all images on this page",
      contexts: ["page", "image"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_ALL_VIDEOS_ID,
      parentId: CONTEXT_PARENT_ID,
      title: "Download all videos on this page",
      contexts: ["page", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_ALL_LINKS_ID,
      parentId: CONTEXT_PARENT_ID,
      title: "Download all links on this page",
      contexts: ["page", "link"],
    });
    chrome.contextMenus.create({
      id: "zentra-sep-prefs",
      parentId: CONTEXT_PARENT_ID,
      type: "separator",
      contexts: ["page", "link", "image", "video", "audio"],
    });
    chrome.contextMenus.create({
      id: CONTEXT_TOGGLE_CAPTURE_ID,
      parentId: CONTEXT_PARENT_ID,
      title: autoCaptureEnabled ? "Auto-capture: ON ✓" : "Auto-capture: OFF",
      contexts: ["page", "link", "image", "video", "audio"],
    });
  });
}

function updateToggleMenuTitle(enabled) {
  try {
    chrome.contextMenus.update(
      CONTEXT_TOGGLE_CAPTURE_ID,
      { title: enabled ? "Auto-capture: ON ✓" : "Auto-capture: OFF" },
      () => { void chrome.runtime.lastError; }
    );
  } catch {}
}

function sanitizeBatchFilename(raw, fallbackExt = "") {
  let clean = String(raw || "")
    .split("?")[0]
    .split("#")[0]
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  if (!clean) clean = fallbackExt ? `download.${fallbackExt}` : "download";
  if (fallbackExt && !/\.[a-zA-Z0-9]{2,5}$/.test(clean)) {
    clean = `${clean}.${fallbackExt}`;
  }
  return clean;
}

function isMediaPageLikeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (
      h === "youtu.be" ||
      h.endsWith("youtube.com") ||
      h.endsWith("tiktok.com") ||
      h.endsWith("vimeo.com") ||
      h.endsWith("dailymotion.com") ||
      h.endsWith("twitch.tv") ||
      h.endsWith("fb.watch") ||
      h.endsWith("soundcloud.com") ||
      h.endsWith("bilibili.com") ||
      h.endsWith("rumble.com") ||
      h.endsWith("streamable.com")
    ) {
      return true;
    }
    if (h.endsWith("instagram.com") && (p.startsWith("/reel") || p.startsWith("/p/"))) return true;
    if ((h.endsWith("x.com") || h.endsWith("twitter.com")) && p.includes("/status/")) return true;
    if (h.endsWith("facebook.com") && (p.includes("/reel") || p.includes("/videos/") || p.includes("/watch"))) return true;
    if (h.endsWith("reddit.com") && p.includes("/comments/")) return true;
    return false;
  } catch {
    return false;
  }
}

async function scanActiveTab(tabId, mode) {
  if (!tabId || !chrome.scripting) return [];
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId },
      func: (scanMode) => {
        const seen = new Set();
        const items = [];
        const push = (url, filename, category, isMedia = false) => {
          if (!url || typeof url !== "string") return;
          const trimmed = url.trim();
          if (!/^https?:\/\//i.test(trimmed)) return;
          try {
            const u = new URL(trimmed);
            const h = u.hostname.toLowerCase();
            if (h === "localhost" || h === "127.0.0.1" || h === "::1") return;
            const norm = u.toString();
            if (seen.has(norm)) return;
            seen.add(norm);
            items.push({ url: norm, filename: filename || "", category, isMedia });
          } catch {}
        };

        const nameFromUrl = (raw) => {
          try {
            const seg = new URL(raw).pathname.split("/").pop() || "";
            return decodeURIComponent(seg.split("?")[0]).slice(0, 120);
          } catch {
            return "";
          }
        };

        if (scanMode === "images") {
          for (const img of document.querySelectorAll("img")) {
            const w = img.naturalWidth || img.width || 0;
            const h = img.naturalHeight || img.height || 0;
            if (w > 0 && h > 0 && w < 100 && h < 100) continue; // skip tiny icons/avatars
            let bestUrl = img.currentSrc || img.src || "";
            if (img.srcset) {
              const parts = img.srcset
                .split(",")
                .map((s) => s.trim().split(/\s+/))
                .filter((p) => p[0] && /^https?:\/\//i.test(p[0]));
              if (parts.length > 0) {
                parts.sort((a, b) => (parseInt(b[1] || "0", 10) || 0) - (parseInt(a[1] || "0", 10) || 0));
                bestUrl = parts[0][0];
              }
            }
            push(bestUrl, nameFromUrl(bestUrl) || "image.jpg", "pictures", false);
            if (items.length >= 50) break;
          }
          return items;
        }

        if (scanMode === "videos") {
          for (const v of document.querySelectorAll("video, audio")) {
            const tag = v.tagName.toLowerCase();
            const cat = tag === "audio" ? "music" : "videos";
            const src = v.currentSrc || v.src || "";
            if (src && !src.startsWith("blob:")) {
              push(src, nameFromUrl(src) || (cat === "music" ? "audio.mp3" : "video.mp4"), cat, false);
            }
            for (const s of v.querySelectorAll("source[src]")) {
              if (s.src && !s.src.startsWith("blob:")) {
                push(s.src, nameFromUrl(s.src) || (cat === "music" ? "audio.mp3" : "video.mp4"), cat, false);
              }
            }
          }
          // Also collect public video/reel links on the page (e.g., Instagram, YouTube, TikTok)
          const pageHost = location.hostname.toLowerCase();
          for (const a of document.querySelectorAll("a[href]")) {
            const href = a.href || "";
            if (!/^https?:\/\//i.test(href)) continue;
            try {
              const u = new URL(href);
              const p = u.pathname.toLowerCase();
              const isVidLink =
                (pageHost.includes("instagram.com") && (p.startsWith("/reel/") || p.startsWith("/reels/") || p.startsWith("/p/"))) ||
                (pageHost.includes("youtube.com") && (p === "/watch" || p.startsWith("/shorts/"))) ||
                (pageHost.includes("tiktok.com") && p.includes("/video/")) ||
                (pageHost.includes("facebook.com") && (p.includes("/reel") || p.includes("/videos/"))) ||
                /\.(mp4|mkv|webm|mov|m4v|mp3|m4a|wav|flac)(\?|$)/i.test(u.pathname);
              if (isVidLink) {
                const isDirectFile = /\.(mp4|mkv|webm|mov|m4v|mp3|m4a|wav|flac)(\?|$)/i.test(u.pathname);
                const label = (a.getAttribute("aria-label") || a.textContent || "").trim().slice(0, 80);
                push(
                  u.toString(),
                  isDirectFile ? nameFromUrl(u.toString()) : `${label || "video"}.mp4`,
                  "videos",
                  !isDirectFile
                );
              }
            } catch {}
            if (items.length >= 40) break;
          }
          return items;
        }

        if (scanMode === "links") {
          const extRe = /\.(zip|rar|7z|tar|gz|xz|exe|msi|dmg|pkg|deb|rpm|appimage|pdf|doc|docx|xls|xlsx|ppt|pptx|csv|epub|mp4|mkv|webm|mov|avi|mp3|wav|flac|m4a|ogg|png|jpe?g|webp|gif|svg|iso|apk)(\?|$)/i;
          for (const a of document.querySelectorAll("a[href]")) {
            const href = a.href || "";
            if (extRe.test(href)) {
              push(href, nameFromUrl(href), "", false);
            }
            if (items.length >= 60) break;
          }
          return items;
        }

        return items;
      },
      args: [mode],
    });
    return Array.isArray(result) ? result : [];
  } catch {
    return [];
  }
}

async function queueBatchItems(items, label) {
  if (!items || items.length === 0) {
    await savePrefs({
      lastStatus: `No ${label} found on this page`,
      lastError: "",
    });
    return;
  }
  let okCount = 0;
  for (const item of items) {
    if (!isSafeHttpUrl(item.url)) continue;
    const isMedia = Boolean(item.isMedia) || isMediaPageLikeUrl(item.url);
    const filename = sanitizeBatchFilename(
      item.filename,
      item.category === "pictures" ? "jpg" : item.category === "music" ? "mp3" : isMedia ? "mp4" : ""
    );
    const endpoint = isMedia ? "/api/media/download" : "/api/downloads";
    const body = isMedia
      ? {
          url: item.url,
          filename,
          category: item.category || "videos",
          smartSort: true,
          formatId: "bestvideo+bestaudio/best",
        }
      : {
          url: item.url,
          filename,
          category: item.category || "",
          smartSort: true,
        };
    const res = await sendToLocalServer(endpoint, body, "POST");
    if (res.ok) okCount += 1;
    else if (okCount === 0 && res.error === "Local engine offline") {
      await savePrefs({
        lastStatus: "Zentra desktop app offline",
        lastError: "Open Zentra app first to queue batch downloads.",
      });
      return;
    }
  }
  await savePrefs({
    lastStatus: `Queued ${okCount} ${label} in Zentra`,
    lastError: "",
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(
    { ...DEFAULT_PREFS, autoCaptureV03Migrated: false },
    (existing) => {
      const next = { ...DEFAULT_PREFS, ...existing };
      // One-time upgrade: old installs defaulted autoCapture to false.
      if (!existing.autoCaptureV03Migrated) {
        next.autoCapture = true;
        next.autoCaptureV03Migrated = true;
      }
      chrome.storage.local.set(next, () => {
        buildContextMenus(next.autoCapture !== false);
      });
    }
  );
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === CONTEXT_TOGGLE_CAPTURE_ID) {
    const prefs = await getPrefs();
    const nextVal = !(prefs.autoCapture !== false);
    autoCaptureCached = nextVal;
    await savePrefs({
      autoCapture: nextVal,
      lastStatus: nextVal ? "Auto-capture enabled" : "Auto-capture paused",
      lastError: "",
    });
    updateToggleMenuTitle(nextVal);
    return;
  }

  if (info.menuItemId === CONTEXT_ALL_IMAGES_ID && tab && tab.id) {
    const items = await scanActiveTab(tab.id, "images");
    await queueBatchItems(items, "images");
    return;
  }

  if (info.menuItemId === CONTEXT_ALL_VIDEOS_ID && tab && tab.id) {
    const items = await scanActiveTab(tab.id, "videos");
    await queueBatchItems(items, "videos");
    return;
  }

  if (info.menuItemId === CONTEXT_ALL_LINKS_ID && tab && tab.id) {
    const items = await scanActiveTab(tab.id, "links");
    await queueBatchItems(items, "links");
    return;
  }

  if (info.menuItemId === CONTEXT_PAGE_VIDEO_ID) {
    const targetUrl = (tab && tab.url) || info.pageUrl;
    if (!targetUrl || !isSafeHttpUrl(targetUrl)) return;
    const parsed = new URL(targetUrl);
    const pageTitle = String((tab && tab.title) || "video")
      .replace(/[<>:"/\\|?*]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    const result = await sendToNativeHost({
      type: "CONFIRM_MEDIA_DOWNLOAD",
      version: "0.3.0",
      url: parsed.toString(),
      host: parsed.host,
      filename: `${pageTitle || "video"}.mp4`,
      qualityLabel: "Best available (Auto max)",
      formatId: "bestvideo+bestaudio/best",
      ext: "mp4",
      category: "videos",
      estimatedBytes: null,
      source: "context-menu-page-video",
      requestedAt: new Date().toISOString(),
    });
    await savePrefs({
      lastStatus: result.ok ? "Sent to Zentra" : "Zentra desktop bridge not connected",
      lastError: result.ok ? "" : result.error,
    });
    return;
  }

  if (info.menuItemId !== CONTEXT_MENU_ID) return;
  if (info.mediaType === "image" && info.srcUrl && isSafeHttpUrl(info.srcUrl)) {
    const parsed = new URL(info.srcUrl);
    const rawName = (parsed.pathname.split("/").pop() || "image.jpg").split("?")[0];
    const hasExt = /\.(jpg|jpeg|png|webp|gif|bmp|svg|heic)$/i.test(rawName);
    await handoffUrl(info.srcUrl, hasExt ? rawName : `${rawName || "image"}.jpg`);
    return;
  }
  if (info.linkUrl && isSafeHttpUrl(info.linkUrl)) {
    await handoffUrl(info.linkUrl);
    return;
  }
  const mediaCandidate =
    (info.srcUrl && isSafeHttpUrl(info.srcUrl) && !info.srcUrl.startsWith("blob:")
      ? info.srcUrl
      : "") || info.pageUrl;
  if (!mediaCandidate || !isSafeHttpUrl(mediaCandidate)) return;
  const parsed = new URL(mediaCandidate);
  const pageTitle = String((tab && tab.title) || "video")
    .replace(/[<>:"/\\|?*]+/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 140);
  const isAudio = info.mediaType === "audio";
  const result = await sendToNativeHost({
    type: "CONFIRM_MEDIA_DOWNLOAD",
    version: "0.3.0",
    url: parsed.toString(),
    host: parsed.host,
    filename: `${pageTitle || "video"}.${isAudio ? "mp3" : "mp4"}`,
    qualityLabel: "Best available (Auto max)",
    formatId: isAudio ? "bestaudio/best" : "bestvideo+bestaudio/best",
    ext: isAudio ? "mp3" : "mp4",
    category: isAudio ? "music" : "videos",
    estimatedBytes: null,
    source: "context-menu-media",
    requestedAt: new Date().toISOString(),
  });
  await savePrefs({
    lastStatus: result.ok ? "Sent to Zentra" : "Zentra desktop bridge not connected",
    lastError: result.ok ? "" : result.error,
  });
});

// Full IDM-style automatic browser download interception.
// Pauses synchronously on line 1 so tiny images (Pinterest, etc.) never finish
// downloading inside Edge before Zentra accepts the handoff!
const interceptedDownloadIds = new Set();
let autoCaptureCached = true;

chrome.storage.local.get({ autoCapture: true }, (items) => {
  autoCaptureCached = items.autoCapture !== false;
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.autoCapture) {
    autoCaptureCached = changes.autoCapture.newValue !== false;
    updateToggleMenuTitle(autoCaptureCached);
  }
});

async function tryInterceptBrowserDownload(downloadItem) {
  if (!downloadItem || interceptedDownloadIds.has(downloadItem.id)) return;
  const url = downloadItem.finalUrl || downloadItem.url;
  if (!isSafeHttpUrl(url)) return;
  if (downloadItem.byExtensionId === chrome.runtime.id) return;

  // Pause synchronously before any async await to beat Edge's fast image download!
  const didPause = autoCaptureCached;
  if (didPause) {
    interceptedDownloadIds.add(downloadItem.id);
    try {
      chrome.downloads.pause(downloadItem.id, () => {
        void chrome.runtime.lastError;
      });
    } catch {}
  }

  const prefs = await getPrefs();
  autoCaptureCached = prefs.autoCapture !== false;
  if (!autoCaptureCached) {
    interceptedDownloadIds.delete(downloadItem.id);
    if (didPause) {
      try { chrome.downloads.resume(downloadItem.id, () => { void chrome.runtime.lastError; }); } catch {}
    }
    await savePrefs({ lastError: "Auto-capture is turned OFF in extension popup." });
    return;
  }

  const cfg = await getLiveCaptureConfig();
  if (!shouldInterceptDownload(downloadItem, cfg)) {
    interceptedDownloadIds.delete(downloadItem.id);
    if (didPause) {
      try { chrome.downloads.resume(downloadItem.id, () => { void chrome.runtime.lastError; }); } catch {}
    }
    await savePrefs({ lastStatus: "Skipped by file-type filter", lastError: "" });
    return;
  }

  interceptedDownloadIds.add(downloadItem.id);
  let rawName = downloadItem.filename ? String(downloadItem.filename).split(/[/\\]/).pop() : "";
  const ext = detectExtFromItem(url, rawName, downloadItem.mime);
  if (!rawName) {
    try {
      rawName = new URL(url).pathname.split("/").pop() || "";
    } catch {}
  }
  if (!rawName) rawName = ext ? `download.${ext}` : "download.bin";
  else if (ext && !rawName.includes(".")) rawName = `${rawName}.${ext}`;

  const result = await sendToLocalServer("/api/bridge/request", {
    url,
    filename: rawName,
    estimatedBytes: downloadItem.totalBytes > 0 ? downloadItem.totalBytes : null,
    qualityLabel: downloadItem.mime || "Intercepted download",
    source: "browser-intercept",
    isMedia: false,
  });

  if (result.ok) {
    await savePrefs({ lastStatus: `Intercepted: ${rawName || "download"}`, lastError: "" });
    chrome.downloads.cancel(downloadItem.id, () => {
      void chrome.runtime.lastError;
      chrome.downloads.erase({ id: downloadItem.id }, () => {
        void chrome.runtime.lastError;
      });
    });
  } else {
    interceptedDownloadIds.delete(downloadItem.id);
    if (didPause) {
      try { chrome.downloads.resume(downloadItem.id, () => { void chrome.runtime.lastError; }); } catch {}
    }
    await savePrefs({ lastStatus: "Zentra engine offline", lastError: result.error });
  }
}

chrome.downloads.onCreated.addListener((downloadItem) => {
  void tryInterceptBrowserDownload(downloadItem);
});

// Edge/Chrome often fills `filename` & `finalUrl` here (especially for images like download.jpg)
if (chrome.downloads.onDeterminingFilename) {
  chrome.downloads.onDeterminingFilename.addListener((downloadItem) => {
    void tryInterceptBrowserDownload(downloadItem);
  });
}

// Messages from popup UI
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "PING_HOST") {
    sendToNativeHost({ type: "PING", version: "0.2.0" }).then(async (res) => {
      await savePrefs({
        lastStatus: res.ok ? "Connected to Zentra" : "Desktop bridge not installed",
        lastError: res.ok ? "" : res.error,
      });
      sendResponse(res);
    });
    return true;
  }

  if (message.type === "SEND_URL") {
    handoffUrl(message.url, message.filename || "").then((res) => sendResponse(res));
    return true;
  }

  if (message.type === "FETCH_FORMATS") {
    if (!isSafeHttpUrl(message.url)) {
      sendResponse({ ok: false, error: "Unsupported URL scheme." });
      return false;
    }
    sendToNativeHost({
      type: "FETCH_FORMATS",
      version: "0.3.0",
      url: message.url,
    }).then((res) => sendResponse(res));
    return true;
  }

  if (message.type === "START_MEDIA_DIRECT") {
    if (!isSafeHttpUrl(message.url)) {
      sendResponse({ ok: false, error: "Unsupported URL scheme." });
      return false;
    }
    sendToLocalServer("/api/media/download", {
      url: message.url,
      filename: message.filename || "video.mp4",
      folder: message.folder || undefined,
      category: message.category || "videos",
      smartSort: message.folder ? false : true,
      startPaused: Boolean(message.startPaused),
      formatId: message.formatId || "",
      audioFormat: message.audioFormat || undefined,
      clipStart: message.clipStart || undefined,
      clipEnd: message.clipEnd || undefined,
      openWhenFinished: Boolean(message.openWhenFinished),
      totalBytes: message.estimatedBytes || null,
    }).then(async (res) => {
      if (res.ok) {
        await savePrefs({ lastStatus: "Download started", lastError: "" });
      } else {
        await savePrefs({ lastStatus: "Could not start download", lastError: res.error });
      }
      sendResponse(res);
    });
    return true;
  }

  if (message.type === "SEND_MEDIA_CONFIRM") {
    if (!isSafeHttpUrl(message.url)) {
      sendResponse({ ok: false, error: "Unsupported URL scheme." });
      return false;
    }
    const parsed = new URL(message.url);
    sendToNativeHost({
      type: "CONFIRM_MEDIA_DOWNLOAD",
      version: "0.3.0",
      url: parsed.toString(),
      host: parsed.host,
      filename: message.filename || "video.mp4",
      qualityLabel: message.qualityLabel || "Best Available",
      formatId: message.formatId || "",
      ext: message.ext || "mp4",
      category: message.category || "videos",
      estimatedBytes: message.estimatedBytes || null,
      source: "youtube-overlay",
      requestedAt: new Date().toISOString(),
    }).then(async (res) => {
      if (res.ok) {
        await savePrefs({ lastStatus: "Opened in Zentra app", lastError: "" });
        focusZentraTab();
      } else {
        await savePrefs({
          lastStatus: "Zentra desktop bridge not connected",
          lastError: res.error,
        });
      }
      sendResponse(res);
    });
    return true;
  }

  return false;
});
