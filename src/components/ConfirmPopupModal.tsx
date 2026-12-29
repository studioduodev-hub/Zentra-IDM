import React, { useEffect, useState } from "react";
import {
  ChevronDown,
  Clock,
  Download,
  FileText,
  Film,
  FolderOpen,
  Layers,
  Loader2,
  X,
} from "lucide-react";
import { BrandLogo } from "./BrandLogo";
import { apiFetchMediaFormats, type BackendMode } from "../utils/backend";
import type { DownloadCategory, MediaInfoResult } from "../types/download";
import { formatBytes, formatShortLocation, sanitizeFilenameClient } from "../utils/format";

export interface BridgeDownloadRequest {
  url: string;
  host: string;
  filename: string;
  qualityLabel: string;
  formatId: string;
  ext: string;
  category: DownloadCategory;
  estimatedBytes: number | null;
  source: string;
  isMedia: boolean;
}

export interface ConfirmStartOptions {
  editedFilename: string;
  folder: string;
  category: DownloadCategory;
  formatId?: string | null;
  audioFormat?: string | null;
  clipStart?: string | null;
  clipEnd?: string | null;
  openWhenFinished?: boolean;
  startPaused?: boolean;
  totalBytes?: number | null;
}

interface ConfirmPopupModalProps {
  request: BridgeDownloadRequest | null;
  backendMode: BackendMode;
  defaultFolder: string;
  smartSort: boolean;
  connectionsPerDownload: number;
  onClose: () => void;
  onStart: (req: BridgeDownloadRequest, options: ConfirmStartOptions) => void;
}

interface FormatChoice {
  id: string;
  label: string;
  detail: string;
  ext: string;
  formatId: string;
  height?: number | null;
  filesize?: number | null;
}

const PRESET_VIDEO: FormatChoice[] = [
  { id: "v_best", label: "Best available (Auto max)", detail: "Highest resolution & FPS", ext: "mp4", formatId: "bestvideo+bestaudio/best", height: null },
  { id: "v4320_60", label: "8K (4320p) 60fps", detail: "Ultra HD · 60fps", ext: "mp4", formatId: "bestvideo[height<=4320][fps>=50]+bestaudio/best", height: 4320 },
  { id: "v4320", label: "8K (4320p)", detail: "Ultra HD · MP4", ext: "mp4", formatId: "bestvideo[height<=4320]+bestaudio/best", height: 4320 },
  { id: "v2160_60", label: "4K (2160p) 60fps", detail: "Ultra HD · 60fps", ext: "mp4", formatId: "bestvideo[height<=2160][fps>=50]+bestaudio/best", height: 2160 },
  { id: "v2160", label: "4K (2160p)", detail: "Ultra HD · MP4", ext: "mp4", formatId: "bestvideo[height<=2160]+bestaudio/best", height: 2160 },
  { id: "v1440_60", label: "2K (1440p) 60fps", detail: "QHD · 60fps", ext: "mp4", formatId: "bestvideo[height<=1440][fps>=50]+bestaudio/best", height: 1440 },
  { id: "v1440", label: "2K (1440p)", detail: "QHD · MP4", ext: "mp4", formatId: "bestvideo[height<=1440]+bestaudio/best", height: 1440 },
  { id: "v1080_60", label: "1080p 60fps", detail: "Full HD · 60fps", ext: "mp4", formatId: "bestvideo[height<=1080][fps>=50]+bestaudio/best", height: 1080 },
  { id: "v1080", label: "1080p", detail: "Full HD · MP4", ext: "mp4", formatId: "bestvideo[height<=1080]+bestaudio/best", height: 1080 },
  { id: "v720", label: "720p", detail: "HD · MP4", ext: "mp4", formatId: "bestvideo[height<=720]+bestaudio/best", height: 720 },
  { id: "v480", label: "480p", detail: "Standard definition", ext: "mp4", formatId: "bestvideo[height<=480]+bestaudio/best", height: 480 },
  { id: "v360", label: "360p", detail: "Compact mobile", ext: "mp4", formatId: "bestvideo[height<=360]+bestaudio/best", height: 360 },
];

const AUDIO_CHOICES: FormatChoice[] = [
  { id: "mp3", label: "MP3", detail: "320 kbps", ext: "mp3", formatId: "bestaudio/best" },
  { id: "m4a", label: "M4A", detail: "Original quality, not converted", ext: "m4a", formatId: "bestaudio[ext=m4a]/bestaudio/best" },
  { id: "opus", label: "Opus", detail: "Original quality, not converted", ext: "opus", formatId: "bestaudio[ext=webm]/bestaudio/best" },
  { id: "flac", label: "FLAC", detail: "Lossless, smaller than WAV", ext: "flac", formatId: "bestaudio/best" },
];

function stripExtension(name: string): string {
  return name.replace(/\.[a-zA-Z0-9]{2,5}$/, "").trim();
}

function formatDuration(sec?: number | null): string {
  if (!sec || sec <= 0) return "";
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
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
 * Zentra's own native Download dialog (runs INSIDE the Zentra app — never injected on YouTube!).
 * - Media requests (YouTube): full Prism-style Light Mode dialog with MP4/Audio toggle,
 *   Whole video / Only a part clip cutter, radio format list, editable File name, Save to,
 *   Open when finished, and Later ▾ menu.
 * - Direct file requests (installers, PDFs, images): crisp compact confirmation dialog.
 */
export const ConfirmPopupModal: React.FC<ConfirmPopupModalProps> = ({
  request,
  backendMode,
  defaultFolder,
  smartSort,
  connectionsPerDownload,
  onClose,
  onStart,
}) => {
  const [fileStem, setFileStem] = useState("");
  const [folder, setFolder] = useState(defaultFolder);
  const [mediaKind, setMediaKind] = useState<"video" | "audio">("video");
  const [clipMode, setClipMode] = useState<"whole" | "part">("whole");
  const [clipStart, setClipStart] = useState("0:00");
  const [clipEnd, setClipEnd] = useState("");
  const [openWhenFinished, setOpenWhenFinished] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [mediaInfo, setMediaInfo] = useState<MediaInfoResult | null>(null);
  const [selectedId, setSelectedId] = useState<string>("v_best");

  useEffect(() => {
    if (!request) return;
    const isAudio = request.category === "music";
    setFileStem(stripExtension(request.filename) || "download");
    setFolder(defaultFolder);
    setMediaKind(isAudio ? "audio" : "video");
    setClipMode("whole");
    setClipStart("0:00");
    setClipEnd("");
    setOpenWhenFinished(false);
    setLaterOpen(false);
    setMediaInfo(null);

    const ql = request.qualityLabel || "";
    const wants60 = ql.includes("60fps");
    if (isAudio) {
      setSelectedId("mp3");
    } else if (ql.includes("4320") || ql.includes("8K")) {
      setSelectedId(wants60 ? "v4320_60" : "v4320");
    } else if (ql.includes("2160") || ql.includes("4K")) {
      setSelectedId(wants60 ? "v2160_60" : "v2160");
    } else if (ql.includes("1440") || ql.includes("2K")) {
      setSelectedId(wants60 ? "v1440_60" : "v1440");
    } else if (ql.includes("1080")) {
      setSelectedId(wants60 ? "v1080_60" : "v1080");
    } else if (ql.includes("720")) {
      setSelectedId("v720");
    } else if (ql.includes("480")) {
      setSelectedId("v480");
    } else if (ql.includes("360")) {
      setSelectedId("v360");
    } else {
      setSelectedId("v_best");
    }

    if (request.isMedia && backendMode !== "none") {
      let cancelled = false;
      setLoadingInfo(true);
      apiFetchMediaFormats(backendMode, request.url)
        .then((info) => {
          if (cancelled) return;
          setMediaInfo(info);
          if (info.valid) {
            if (info.title) setFileStem(info.title);
            if (info.durationSec) setClipEnd(formatDuration(info.durationSec));
            const videoOpts = info.formats.filter((f) => f.hasVideo);
            if (!isAudio && videoOpts.length > 0) {
              const targetH = ql.match(/(\d{3,4})p/)?.[1];
              const match = targetH
                ? videoOpts.find(
                    (f) =>
                      String(f.height) === targetH &&
                      (!wants60 || (f.fps ?? 0) >= 50)
                  ) || videoOpts.find((f) => String(f.height) === targetH)
                : null;
              setSelectedId((match || videoOpts[0]).formatId);
            }
          }
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoadingInfo(false);
        });
      return () => {
        cancelled = true;
      };
    }
  }, [request, defaultFolder, backendMode]);

  useEffect(() => {
    if (!request) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [request, onClose]);

  if (!request) return null;

  // Compact dialog for regular direct files (Qoder .exe, PDF, images, etc.)
  if (!request.isMedia) {
    const ext = request.ext || request.filename.split(".").pop() || "";
    const shortFolder = formatShortLocation(request.category, smartSort);
    const finalName = sanitizeFilenameClient(
      ext && !fileStem.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
        ? `${fileStem.trim() || "download"}.${ext}`
        : fileStem.trim() || request.filename
    );

    return (
      <div
        className="anim-backdrop fixed inset-0 z-[70] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-popup-title"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div className="anim-modal w-full max-w-md overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
          <div className="flex items-center justify-between border-b border-line bg-sidebar px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <BrandLogo size={24} />
              <div>
                <h2 id="confirm-popup-title" className="text-sm font-medium text-ink">
                  Confirm download
                </h2>
                <p className="text-[11px] text-ink-3">Intercepted from browser</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close popup"
              className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              onStart(request, {
                editedFilename: finalName,
                folder: folder.trim() || defaultFolder,
                category: request.category,
                totalBytes: request.estimatedBytes,
              });
              onClose();
            }}
            className="space-y-4 p-5 text-xs"
          >
            <div className="flex items-center justify-between gap-3 rounded-xl border border-accent-line bg-accent-muted px-3.5 py-2.5">
              <span className="truncate font-medium text-accent-ink">
                {request.qualityLabel}
              </span>
              <span className="shrink-0 font-mono text-[11px] font-medium tabular-nums text-ink">
                {request.estimatedBytes ? formatBytes(request.estimatedBytes) : "Auto"}
              </span>
            </div>

            <div>
              <label htmlFor="popup-filename" className="mb-1.5 block text-ink-2">
                File name
              </label>
              <input
                id="popup-filename"
                type="text"
                value={fileStem}
                onChange={(e) => setFileStem(e.target.value)}
                className="h-9 w-full rounded-lg border border-line-strong bg-base px-3 text-[13px] text-ink focus:border-accent focus:outline-none"
              />
            </div>

            <div>
              <span className="mb-1.5 block text-ink-2">
                Save to folder
              </span>
              <div className="flex h-9 w-full items-center gap-2 rounded-lg border border-line-strong bg-base px-3 text-xs text-ink">
                <FolderOpen className="h-4 w-4 shrink-0 text-ink-3" strokeWidth={1.5} />
                <span className="truncate font-medium">{shortFolder}</span>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-line bg-base px-3 py-2 text-[11px] text-ink-3">
              <span className="flex items-center gap-1.5">
                <Layers className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
                Parallel connections
              </span>
              <span className="font-mono font-medium tabular-nums text-ink">
                {connectionsPerDownload} chunks
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3.5">
              <button
                type="button"
                onClick={onClose}
                className="zf-press h-9 rounded-lg border border-line-strong bg-raised px-4 font-medium text-ink hover:bg-line-strong"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="zf-press flex h-9 items-center gap-2 rounded-lg bg-accent px-4 font-medium text-accent-fg hover:bg-accent-hover"
              >
                <Download className="h-3.5 w-3.5" strokeWidth={2} />
                Start Download
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Full Zentra App "Download video" dialog (runs cleanly inside Zentra, NOT on YouTube!)
  const detectedVideos = mediaInfo?.valid
    ? mediaInfo.formats.filter((f) => f.hasVideo)
    : [];
  const liveVideoList: FormatChoice[] =
    detectedVideos.length > 0
      ? [
          {
            id: "v_best",
            label: "Best available (Auto max)",
            detail: "Highest resolution & FPS",
            ext: "mp4",
            formatId: "bestvideo+bestaudio/best",
            height: detectedVideos[0]?.height ?? null,
            filesize: detectedVideos[0]?.filesize ?? null,
          },
          ...detectedVideos.map((f) => ({
            id: f.formatId,
            label: f.label || f.formatId,
            detail: `${f.ext.toUpperCase()}${f.fps && f.fps >= 50 ? ` · ${f.fps}fps` : ""}`,
            ext: f.ext || "mp4",
            formatId: f.formatId,
            height: f.height,
            filesize: f.filesize,
          })),
        ]
      : PRESET_VIDEO;

  const firstAudioSize = mediaInfo?.audioFormats?.[0]?.filesize ?? null;
  const audioList: FormatChoice[] = AUDIO_CHOICES.map((a) => ({
    ...a,
    filesize: a.id === "flac" ? null : firstAudioSize,
  }));

  const currentList = mediaKind === "video" ? liveVideoList : audioList;
  const activeChoice = currentList.find((c) => c.id === selectedId) || currentList[0];
  const activeExt = activeChoice?.ext || (mediaKind === "video" ? "mp4" : "mp3");
  const thumbUrl = mediaInfo?.thumbnail || getYoutubeThumb(request.url);
  const durationLabel = formatDuration(mediaInfo?.durationSec);

  const submitMedia = (paused = false) => {
    const cleanName = sanitizeFilenameClient(`${fileStem.trim() || "media"}.${activeExt}`);
    onStart(request, {
      editedFilename: cleanName,
      folder: folder.trim() || defaultFolder,
      category: mediaKind === "audio" ? "music" : "videos",
      formatId: activeChoice?.formatId || request.formatId || null,
      audioFormat: mediaKind === "audio" ? activeExt : null,
      clipStart: clipMode === "part" ? clipStart.trim() : null,
      clipEnd: clipMode === "part" ? clipEnd.trim() : null,
      openWhenFinished,
      startPaused: paused,
      totalBytes: activeChoice?.filesize ?? request.estimatedBytes ?? null,
    });
    onClose();
  };

  return (
    <div
      className="anim-backdrop fixed inset-0 z-[70] flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-video-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal flex max-h-[92vh] w-full max-w-[600px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-base shadow-modal">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-card px-5 py-3.5">
          <div className="flex items-center gap-2 text-sm font-medium text-ink">
            <Film className="h-4 w-4 text-accent" strokeWidth={1.75} />
            <span id="download-video-title">Download video</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5">
          {/* Thumbnail + Title strip */}
          <div className="flex items-center gap-3.5">
            <div className="relative h-[70px] w-[124px] shrink-0 overflow-hidden rounded-xl border border-line bg-card">
              {thumbUrl ? (
                <img src={thumbUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-ink-3">
                  <Film className="h-5 w-5" strokeWidth={1.5} />
                </div>
              )}
              {durationLabel && (
                <span className="absolute bottom-1 right-1 rounded bg-ink/85 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-white">
                  {durationLabel}
                </span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="line-clamp-2 text-[15px] font-medium leading-snug text-ink">
                {mediaInfo?.title || fileStem}
              </div>
              <div className="mt-1 flex items-center gap-2 text-xs text-ink-3">
                <span className="truncate">
                  {mediaInfo?.artist ? `${mediaInfo.artist} · ` : ""}
                  {mediaInfo?.host || request.host}
                </span>
                {loadingInfo && (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" strokeWidth={1.75} />
                )}
              </div>
            </div>
          </div>

          {/* Dual segmented controls */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="grid grid-cols-2 gap-0.5 rounded-xl border border-line-strong bg-raised p-0.5">
              {(["video", "audio"] as const).map((k) => {
                const active = mediaKind === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      setMediaKind(k);
                      setSelectedId(k === "audio" ? "mp3" : liveVideoList[0]?.id || "v_best");
                    }}
                    className={`h-8 rounded-[9px] text-xs font-medium transition-[background-color,color,box-shadow] duration-150 ${
                      active
                        ? "bg-card text-ink shadow-sm"
                        : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    {k === "video" ? "MP4 video" : "Audio only"}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-0.5 rounded-xl border border-line-strong bg-raised p-0.5">
              {(["whole", "part"] as const).map((k) => {
                const active = clipMode === k;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setClipMode(k)}
                    className={`h-8 rounded-[9px] text-xs font-medium transition-[background-color,color,box-shadow] duration-150 ${
                      active
                        ? "bg-card text-ink shadow-sm"
                        : "text-ink-2 hover:text-ink"
                    }`}
                  >
                    {k === "whole" ? "Whole video" : "Only a part"}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Optional clip range inputs */}
          {clipMode === "part" && (
            <div className="anim-view flex flex-wrap items-center gap-2.5 rounded-xl border border-accent-line bg-accent-muted px-3.5 py-2.5 text-xs">
              <label className="flex items-center gap-1.5 font-medium text-ink">
                <span>From</span>
                <input
                  type="text"
                  value={clipStart}
                  onChange={(e) => setClipStart(e.target.value)}
                  placeholder="0:00"
                  className="h-8 w-20 rounded-lg border border-line-strong bg-card px-2 text-center font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
              <span className="text-ink-3">to</span>
              <label className="flex items-center gap-1.5 font-medium text-ink">
                <span>To</span>
                <input
                  type="text"
                  value={clipEnd}
                  onChange={(e) => setClipEnd(e.target.value)}
                  placeholder="1:30"
                  className="h-8 w-20 rounded-lg border border-line-strong bg-card px-2 text-center font-mono text-xs text-ink focus:border-accent focus:outline-none"
                />
              </label>
              <span className="ml-auto text-[11px] text-ink-3">MM:SS or HH:MM:SS</span>
            </div>
          )}

          {/* Radio format list */}
          <div className="overflow-hidden rounded-xl border border-line bg-card">
            <div className="border-b border-line px-4 py-2 text-[11px] font-medium text-ink-3">
              {mediaKind === "video" ? "Video quality" : "Audio format"}
            </div>
            <div className="max-h-48 divide-y divide-line overflow-y-auto">
              {currentList.map((opt) => {
                const selected = activeChoice?.id === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSelectedId(opt.id)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-xs transition-colors ${
                      selected ? "bg-accent-muted" : "hover:bg-raised/60"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <span
                        className={`h-4 w-4 shrink-0 rounded-full transition-colors ${
                          selected
                            ? "border-[5px] border-accent bg-card"
                            : "border-2 border-line-strong bg-card"
                        }`}
                      />
                      <span className="font-medium text-ink">{opt.label}</span>
                      <span className="truncate text-ink-3">{opt.detail}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-2">
                      {opt.filesize ? `~${formatBytes(opt.filesize)}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* File name / Save to / Open when finished */}
          <div className="divide-y divide-line rounded-xl border border-line bg-card text-xs">
            <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex shrink-0 items-center gap-2 text-ink-2">
                <FileText className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
                File name
              </span>
              <div className="flex h-8 w-full overflow-hidden rounded-lg border border-line-strong bg-sidebar focus-within:border-accent sm:max-w-[340px]">
                <input
                  type="text"
                  value={fileStem}
                  onChange={(e) => setFileStem(e.target.value)}
                  className="min-w-0 flex-1 bg-transparent px-2.5 text-xs text-ink focus:outline-none"
                />
                <span className="flex shrink-0 items-center border-l border-line bg-raised px-2.5 font-mono text-[11px] text-ink-3">
                  .{activeExt}
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between">
              <span className="flex shrink-0 items-center gap-2 text-ink-2">
                <FolderOpen className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
                Save to
              </span>
              <div className="flex h-8 w-full items-center rounded-lg border border-line-strong bg-sidebar px-2.5 text-xs font-medium text-ink sm:max-w-[340px]">
                {formatShortLocation(mediaKind === "audio" ? "music" : "videos", smartSort)}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 px-4 py-2.5">
              <span className="text-ink-2">Open when finished</span>
              <button
                type="button"
                role="switch"
                aria-checked={openWhenFinished}
                aria-label="Open when finished"
                onClick={() => setOpenWhenFinished((v) => !v)}
                className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
                  openWhenFinished ? "border-accent bg-accent" : "border-line-strong bg-raised"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-3.5 w-3.5 rounded-full bg-card transition-transform ${
                    openWhenFinished ? "left-0.5 translate-x-4" : "left-0.5 translate-x-0"
                  }`}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-card px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="zf-press h-9 rounded-lg px-3 text-xs font-medium text-ink-2 hover:bg-raised hover:text-ink"
          >
            Cancel
          </button>

          <div className="flex items-center gap-2">
            <div className="relative">
              <button
                type="button"
                onClick={() => setLaterOpen((v) => !v)}
                className="zf-press flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-3 text-xs font-medium text-ink hover:bg-raised"
              >
                <Clock className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
                <span>Later</span>
                <ChevronDown className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
              </button>
              {laterOpen && (
                <div className="anim-dropdown absolute bottom-[calc(100%+6px)] right-0 z-10 w-44 rounded-xl border border-line-strong bg-card p-1 shadow-menu">
                  <button
                    type="button"
                    onClick={() => submitMedia(true)}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs text-ink hover:bg-accent-muted hover:text-accent-ink"
                  >
                    Save as paused
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => submitMedia(false)}
              className="zf-press flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-medium text-accent-fg hover:bg-accent-hover"
            >
              <Download className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Download {activeExt.toUpperCase()}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
