import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  Download,
  Film,
  Loader2,
  Music,
  X,
} from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import type { BridgeDownloadRequest } from "./components/ConfirmPopupModal";
import { DEFAULT_SETTINGS } from "./data/defaultSettings";
import type { AppSettings, MediaInfoResult } from "./types/download";
import {
  apiClearPendingPopup,
  apiClosePopupWindow,
  apiFetchMediaFormats,
  apiGetPendingPopup,
  apiLoadSettings,
  apiStartDownload,
  apiStartMediaDownload,
  detectBackendMode,
} from "./utils/backend";
import { formatBytes, sanitizeFilenameClient } from "./utils/format";

function stripExt(name: string): string {
  return name.replace(/\.[a-zA-Z0-9]{2,5}$/, "").trim();
}

function getYoutubeThumb(url: string): string | null {
  try {
    const u = new URL(url);
    const vid =
      u.searchParams.get("v") ||
      (u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : "") ||
      (u.hostname === "youtu.be" ? u.pathname.replace("/", "") : "");
    return vid ? `https://i.ytimg.com/vi/${vid}/hqdefault.jpg` : null;
  } catch {
    return null;
  }
}

/**
 * Standalone floating OS popup window (`index.html?window=popup`).
 * Opens ABOVE YouTube / browser even when the main Zentra window is closed in the System Tray.
 */
export default function PopupApp() {
  const [request, setRequest] = useState<BridgeDownloadRequest | null>(null);
  const [defaultFolder, setDefaultFolder] = useState(DEFAULT_SETTINGS.defaultFolder);
  const [smartSort, setSmartSort] = useState(true);
  const [fileStem, setFileStem] = useState("");
  const [mediaKind, setMediaKind] = useState<"video" | "audio">("video");
  const [loading, setLoading] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<MediaInfoResult | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | null = null;

    const init = async () => {
      const detected = await detectBackendMode();
      if (disposed) return;
      if (detected.platform?.defaultDownloadDir) {
        setDefaultFolder(detected.platform.defaultDownloadDir);
      }
      const saved = await apiLoadSettings("tauri").catch(() => null);
      if (saved && !disposed) {
        try {
          const parsed = JSON.parse(saved) as Partial<AppSettings>;
          const raw = (parsed.defaultFolder || "").trim();
          const isAbs = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("/");
          if (isAbs) setDefaultFolder(raw);
          if (typeof parsed.autoCategorizeSubfolders === "boolean") {
            setSmartSort(parsed.autoCategorizeSubfolders);
          }
        } catch {
          // ignore
        }
      }

      const initial = await apiGetPendingPopup();
      if (initial && !disposed) {
        setRequest(initial);
      }

      unsub = await listen<BridgeDownloadRequest>("bridge-download-request", (e) => {
        if (!disposed) setRequest(e.payload);
      });
    };

    void init();
    return () => {
      disposed = true;
      if (unsub) unsub();
    };
  }, []);

  useEffect(() => {
    if (!request) return;
    setErrorMsg("");
    setSubmitting(false);
    setFileStem(stripExt(request.filename) || "download");
    const isAudio = request.category === "music";
    setMediaKind(isAudio ? "audio" : "video");
    setSelectedFormatId(request.formatId || "bestvideo+bestaudio/best");
    setMediaInfo(null);

    if (request.isMedia) {
      let cancelled = false;
      setLoading(true);
      apiFetchMediaFormats("tauri", request.url)
        .then((info) => {
          if (cancelled) return;
          setMediaInfo(info);
          if (info.valid) {
            if (info.title) setFileStem(info.title);
            const videos = info.formats.filter((f) => f.hasVideo);
            if (!isAudio && videos.length > 0 && (!request.formatId || request.formatId === "bestvideo+bestaudio/best")) {
              setSelectedFormatId(videos[0].formatId);
            }
          } else if (info.error) {
            setErrorMsg(info.error);
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [request]);

  const handleClose = async () => {
    await apiClearPendingPopup();
    await apiClosePopupWindow();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleDownload = async (startPaused = false) => {
    if (!request || submitting) return;
    setSubmitting(true);
    setErrorMsg("");
    const ext =
      mediaKind === "audio"
        ? "mp3"
        : request.ext || (request.isMedia ? "mp4" : request.filename.split(".").pop() || "bin");
    const safeBase = fileStem.trim() || "download";
    const finalName = sanitizeFilenameClient(
      safeBase.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
        ? safeBase
        : `${safeBase}.${ext}`
    );

    try {
      if (request.isMedia) {
        await apiStartMediaDownload("tauri", {
          url: request.url,
          filename: finalName,
          folder: defaultFolder,
          category: mediaKind === "audio" ? "music" : "videos",
          smartSort,
          startPaused,
          formatId:
            mediaKind === "audio"
              ? "bestaudio/best"
              : selectedFormatId || request.formatId || null,
          totalBytes: request.estimatedBytes,
        });
      } else {
        await apiStartDownload("tauri", {
          url: request.url,
          filename: finalName,
          folder: defaultFolder,
          category: request.category,
          startPaused,
          smartSort,
          totalBytes: request.estimatedBytes,
          acceptsRanges: true,
          etag: null,
          lastModified: null,
          contentType: null,
        });
      }
      await handleClose();
    } catch (err) {
      setErrorMsg(String(err));
      setSubmitting(false);
    }
  };

  const thumb = request?.isMedia ? getYoutubeThumb(request.url) : null;
  const visibleFormats =
    mediaInfo?.formats?.filter((f) => (mediaKind === "audio" ? f.hasAudio && !f.hasVideo : f.hasVideo)) ??
    [];

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-base text-ink">
      {/* Draggable header bar */}
      <header
        data-tauri-drag-region
        className="flex h-12 shrink-0 items-center justify-between border-b border-line bg-card px-4"
      >
        <div data-tauri-drag-region className="flex items-center gap-2.5">
          <BrandLogo size={22} />
          <span className="text-[13px] font-medium text-ink">
            {request?.isMedia ? "Download video" : "Confirm download"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleClose()}
          aria-label="Close"
          className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.6} />
        </button>
      </header>

      {/* Body */}
      <div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto p-4">
        {!request ? (
          <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-3">
            <Loader2 className="h-4 w-4 animate-spin text-accent" />
            Waiting for download link…
          </div>
        ) : (
          <>
            {/* Media preview card */}
            <div className="flex items-center gap-3 rounded-xl border border-line bg-card p-3">
              {thumb ? (
                <img
                  src={thumb}
                  alt=""
                  className="h-14 w-24 shrink-0 rounded-lg border border-line object-cover"
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-ink-3">
                  <Download className="h-5 w-5" strokeWidth={1.6} />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium text-ink">
                  {fileStem || request.filename}
                </div>
                <div className="mt-0.5 truncate text-[11px] text-ink-3">
                  {request.host}
                  {request.estimatedBytes ? ` · ${formatBytes(request.estimatedBytes)}` : ""}
                </div>
              </div>
            </div>

            {/* Editable filename */}
            <div>
              <label htmlFor="floating-name" className="mb-1 block text-[11px] font-medium text-ink-2">
                File name
              </label>
              <input
                id="floating-name"
                type="text"
                value={fileStem}
                onChange={(e) => setFileStem(e.target.value)}
                className="h-9 w-full rounded-lg border border-line-strong bg-card px-3 text-[12.5px] text-ink focus:border-accent focus:outline-none"
              />
            </div>

            {/* Video / Audio switch + format list for media */}
            {request.isMedia && (
              <>
                <div className="inline-flex rounded-lg border border-line-strong bg-card p-0.5">
                  <button
                    type="button"
                    onClick={() => setMediaKind("video")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      mediaKind === "video" ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    <Film className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Video (MP4)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaKind("audio")}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                      mediaKind === "audio" ? "bg-accent text-accent-fg" : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    <Music className="h-3.5 w-3.5" strokeWidth={1.6} />
                    Audio (MP3)
                  </button>
                </div>

                <div className="rounded-xl border border-line bg-card">
                  {loading ? (
                    <div className="flex items-center gap-2 px-3.5 py-4 text-xs text-ink-3">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" />
                      Reading available formats…
                    </div>
                  ) : visibleFormats.length > 0 ? (
                    <div className="max-h-44 divide-y divide-line overflow-y-auto">
                      {mediaKind === "video" && (
                        <button
                          type="button"
                          onClick={() => setSelectedFormatId("bestvideo+bestaudio/best")}
                          className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition-colors ${
                            selectedFormatId === "bestvideo+bestaudio/best"
                              ? "bg-accent-muted text-accent-ink"
                              : "text-ink-2 hover:bg-raised"
                          }`}
                        >
                          <span className="font-medium">Best available (Auto max)</span>
                          <span className="rounded bg-accent-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-ink">
                            MAX
                          </span>
                        </button>
                      )}
                      {visibleFormats.map((f) => {
                        const active = selectedFormatId === f.formatId;
                        return (
                          <button
                            key={f.formatId}
                            type="button"
                            onClick={() => setSelectedFormatId(f.formatId)}
                            className={`flex w-full items-center justify-between px-3.5 py-2 text-left text-xs transition-colors ${
                              active ? "bg-accent-muted text-accent-ink" : "text-ink-2 hover:bg-raised"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 font-medium">
                              <span>{f.label}</span>
                              {f.fps && f.fps >= 50 && !f.label.includes("fps") && (
                                <span className="rounded bg-raised px-1 py-0.5 font-mono text-[10px] text-ink-3">
                                  {f.fps}fps
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-ink-3">
                              {f.filesize ? formatBytes(f.filesize) : f.ext.toUpperCase()}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="px-3.5 py-3 text-xs text-ink-2">
                      {request.qualityLabel || "Best available quality"} — ready to download.
                    </div>
                  )}
                </div>
              </>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-semantic-danger/30 bg-semantic-danger-muted px-3 py-2 text-xs text-semantic-danger">
                {errorMsg}
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer actions */}
      <footer className="flex h-14 shrink-0 items-center justify-between border-t border-line bg-card px-4">
        <button
          type="button"
          onClick={() => void handleClose()}
          className="h-9 rounded-lg border border-line-strong bg-base px-4 text-xs font-medium text-ink transition-colors hover:bg-raised"
        >
          Cancel
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!request || submitting}
            onClick={() => void handleDownload(true)}
            className="h-9 rounded-lg border border-line-strong bg-base px-3.5 text-xs font-medium text-ink-2 transition-colors hover:bg-raised disabled:opacity-50"
          >
            Later
          </button>
          <button
            type="button"
            disabled={!request || submitting}
            onClick={() => void handleDownload(false)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-4 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" strokeWidth={1.8} />
            {submitting
              ? "Starting…"
              : mediaKind === "audio" && request?.isMedia
                ? "Download MP3"
                : request?.isMedia
                  ? "Download MP4"
                  : "Download"}
          </button>
        </div>
      </footer>
    </div>
  );
}
