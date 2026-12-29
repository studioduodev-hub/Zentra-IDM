// Zentra Chromium Extension — Background Service Worker (Manifest V3)
//
// Least-privilege privacy model:
// - Never reads browsing history, page contents, passwords, or cookies.
// - Accepts HTTP/HTTPS URLs only; rejects file:, javascript:, data:, and loopback.
// - Hands off downloads to the local Zentra Native Messaging host (`app.zentra.desktop`).

const NATIVE_HOST_NAME = "app.zentra.desktop";
const LOCAL_SERVER_URL = "http://127.0.0.1:49322";
const CONTEXT_MENU_ID = "zentra-send-link";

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

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: CONTEXT_MENU_ID,
      title: "Download with Zentra",
      contexts: ["link", "image", "video", "audio", "page"],
    });
  });
  chrome.storage.local.get(
    { ...DEFAULT_PREFS, autoCaptureV03Migrated: false },
    (existing) => {
      const next = { ...DEFAULT_PREFS, ...existing };
      // One-time upgrade: old installs defaulted autoCapture to false.
      if (!existing.autoCaptureV03Migrated) {
        next.autoCapture = true;
        next.autoCaptureV03Migrated = true;
      }
      chrome.storage.local.set(next);
    }
  );
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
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
    qualityLabel: "Best Available",
    formatId: "",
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
// Cancels browser built-in download ONLY when Zentra accepts the handoff.
const interceptedDownloadIds = new Set();

async function tryInterceptBrowserDownload(downloadItem) {
  if (!downloadItem || interceptedDownloadIds.has(downloadItem.id)) return;
  const prefs = await getPrefs();
  if (!prefs.autoCapture) {
    await savePrefs({ lastError: "Auto-capture is turned OFF in extension popup." });
    return;
  }

  const url = downloadItem.finalUrl || downloadItem.url;
  if (!isSafeHttpUrl(url)) return;
  if (downloadItem.byExtensionId === chrome.runtime.id) return;

  const cfg = await getLiveCaptureConfig();
  if (!shouldInterceptDownload(downloadItem, cfg)) {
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
      chrome.downloads.erase({ id: downloadItem.id });
    });
  } else {
    interceptedDownloadIds.delete(downloadItem.id);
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
