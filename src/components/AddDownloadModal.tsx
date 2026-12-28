import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Download,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  Music,
  X,
} from "lucide-react";
import {
  apiFetchMediaFormats,
  apiProbeUrl,
  type BackendMode,
} from "../utils/backend";
import { Checkbox } from "./Checkbox";
import { CustomSelect } from "./Dropdown";
import type {
  DiskSpaceInfo,
  DownloadCategory,
  MediaFormatOption,
  MediaInfoResult,
  ProbeResult,
  StartDownloadPayload,
} from "../types/download";
import {
  CATEGORY_LABELS,
  SAFE_TEST_DOWNLOADS,
  detectCategoryFromFilename,
  detectCategoryFromMime,
  detectCategoryFromUrl,
  formatBytes,
  formatShortLocation,
  sanitizeFilenameClient,
  validateDownloadUrlClient,
} from "../utils/format";

interface AddDownloadModalProps {
  isOpen: boolean;
  isDesktop: boolean;
  backendMode: BackendMode;
  smartSort: boolean;
  initialUrl?: string;
  defaultFolder: string;
  disk: DiskSpaceInfo;
  onClose: () => void;
  onConfirm: (
    payload: StartDownloadPayload & { formatId?: string | null },
    host: string
  ) => void;
}

function isMediaUrl(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl.trim()).hostname.toLowerCase();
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
      h.endsWith("reddit.com")
    );
  } catch {
    return false;
  }
}

function ensureExtension(name: string, fallbackExt: string): string {
  const trimmed = name.trim();
  if (!trimmed) return `download.${fallbackExt}`;
  if (/\.[a-zA-Z0-9]{2,5}$/.test(trimmed)) return trimmed;
  return `${trimmed}.${fallbackExt}`;
}

function formatDuration(sec?: number | null): string {
  if (!sec || sec <= 0) return "";
  const total = Math.round(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function formatFriendlyError(raw?: string | null, isMedia = false): string {
  const s = String(raw || "").toLowerCase();
  if (!s) return "Can't download this link right now.";
  if (
    s.includes("not a bot") ||
    s.includes("sign in to confirm") ||
    s.includes("confirm you’re not a bot") ||
    s.includes("confirm you're not a bot") ||
    s.includes("captcha") ||
    s.includes("browser check") ||
    s.includes("anubis")
  ) {
    return isMedia
      ? "Can't download this video — the site asked for sign-in verification."
      : "This page is protected by a browser check. Right-click the image and copy its direct image address.";
  }
  if (
    s.includes("private video") ||
    s.includes("video unavailable") ||
    s.includes("has been removed")
  ) {
    return "Can't download — this video is unavailable or private.";
  }
  if (s.includes("cookies") || s.includes("sign in") || s.includes("login required")) {
    return "Can't download — this link requires signing in.";
  }
  if (s.includes("not available in your country") || s.includes("blocked it")) {
    return "Can't download — this item is restricted in your region.";
  }
  if (s.includes("timed out") || s.includes("timeout") || s.includes("429") || s.includes("503")) {
    return "Can't reach this link right now. Please try again shortly.";
  }
  if (s.includes("http 401") || s.includes("http 403")) {
    return "This site blocked direct access. Right-click the image/file and copy its direct address.";
  }
  if (s.includes("http 404")) {
    return "This file or page wasn't found (404). Please check the URL.";
  }
  if (s.includes("yt-dlp") || s.includes("error:") || s.includes("http")) {
    return isMedia
      ? "Can't download this video. Please check the URL or try another link."
      : "Can't download this link directly. Try copying the direct file or image address.";
  }
  return String(raw);
}

export const AddDownloadModal: React.FC<AddDownloadModalProps> = ({
  isOpen,
  isDesktop,
  backendMode,
  smartSort,
  initialUrl = "",
  defaultFolder,
  disk,
  onClose,
  onConfirm,
}) => {
  const [url, setUrl] = useState(initialUrl);
  const [filename, setFilename] = useState("");
  const [folder, setFolder] = useState(defaultFolder);
  const [category, setCategory] = useState<DownloadCategory>("others");
  const [startPaused, setStartPaused] = useState(false);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [probing, setProbing] = useState(false);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [mediaInfo, setMediaInfo] = useState<MediaInfoResult | null>(null);
  const [selectedFormatId, setSelectedFormatId] = useState("");
  const [showAudios, setShowAudios] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setUrl(initialUrl);
      setFolder(defaultFolder);
      setStartPaused(false);
      setScheduleEnabled(false);
      const later = new Date(Date.now() + 10 * 60 * 1000);
      const pad = (n: number) => String(n).padStart(2, "0");
      setScheduledLocal(
        `${later.getFullYear()}-${pad(later.getMonth() + 1)}-${pad(later.getDate())}T${pad(later.getHours())}:${pad(later.getMinutes())}`
      );
      setProbe(null);
      setMediaInfo(null);
      setSelectedFormatId("");
      setShowAudios(false);
      if (initialUrl) {
        const res = validateDownloadUrlClient(initialUrl);
        if (res.valid) {
          if (isMediaUrl(initialUrl)) {
            setFilename("video.mp4");
            setCategory("videos");
          } else {
            if (res.suggestedFilename) setFilename(res.suggestedFilename);
            const guessed = detectCategoryFromUrl(initialUrl);
            if (guessed) {
              setCategory(guessed);
            } else if (res.suggestedFilename) {
              setCategory(detectCategoryFromFilename(res.suggestedFilename));
            }
          }
        }
      } else {
        setFilename("");
        setCategory("others");
      }
    }
  }, [isOpen, initialUrl, defaultFolder]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  const validation = url.trim() ? validateDownloadUrlClient(url) : null;
  const mediaDetected = Boolean(validation?.valid && isMediaUrl(url));

  // Auto-detect & inspect video/audio formats OR direct files/photo pages immediately on paste
  useEffect(() => {
    if (!isOpen || !isDesktop || !validation?.valid) return;
    let cancelled = false;
    const targetUrl = url.trim();
    const timer = window.setTimeout(async () => {
      setProbing(true);
      if (mediaDetected) {
        setMediaInfo(null);
        try {
          const info = await apiFetchMediaFormats(backendMode, targetUrl);
          if (cancelled) return;
          setMediaInfo(info);
          if (info.valid) {
            const defaultFmt = info.formats[0];
            const ext = defaultFmt?.ext || "mp4";
            if (info.title) setFilename(`${info.title}.${ext}`);
            if (defaultFmt) setSelectedFormatId(defaultFmt.formatId);
            setCategory("videos");
          }
        } catch (err) {
          if (!cancelled) {
            setMediaInfo({ valid: false, formats: [], audioFormats: [], error: String(err) });
          }
        } finally {
          if (!cancelled) setProbing(false);
        }
      } else {
        setProbe(null);
        try {
          const result = await apiProbeUrl(backendMode, targetUrl);
          if (cancelled) return;
          setProbe(result);
          if (result.valid) {
            if (result.suggestedFilename) {
              setFilename(result.suggestedFilename);
            }
            const detectedCat =
              result.category ||
              detectCategoryFromMime(result.contentType) ||
              detectCategoryFromUrl(result.finalUrl || targetUrl) ||
              (result.suggestedFilename
                ? detectCategoryFromFilename(result.suggestedFilename)
                : "others");
            setCategory(detectedCat);
          }
        } catch (err) {
          if (!cancelled) {
            setProbe({ valid: false, acceptsRanges: false, error: String(err) });
          }
        } finally {
          if (!cancelled) setProbing(false);
        }
      }
    }, 350);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isOpen, isDesktop, backendMode, mediaDetected, validation?.valid, url]);

  if (!isOpen) return null;

  const videoFormats = mediaInfo?.formats ?? [];
  const audioFormats = mediaInfo?.audioFormats ?? [];
  const allFormats = [...videoFormats, ...audioFormats];
  const chosenFormat = allFormats.find((f) => f.formatId === selectedFormatId) || null;
  const defaultExt = chosenFormat?.ext || (category === "music" ? "mp3" : mediaDetected ? "mp4" : "bin");
  const safeFilename = sanitizeFilenameClient(
    ensureExtension(filename || validation?.suggestedFilename || "", defaultExt)
  );
  const estimatedBytes = chosenFormat?.filesize ?? probe?.totalBytes ?? null;

  const handleUrlChange = (value: string) => {
    setUrl(value);
    setProbe(null);
    setMediaInfo(null);
    setSelectedFormatId("");
    setShowAudios(false);
    const res = validateDownloadUrlClient(value);
    if (res.valid) {
      if (isMediaUrl(value)) {
        setCategory("videos");
      } else {
        const guessedCat = detectCategoryFromUrl(value);
        if (res.suggestedFilename) setFilename(res.suggestedFilename);
        if (guessedCat) {
          setCategory(guessedCat);
        } else if (res.suggestedFilename) {
          setCategory(detectCategoryFromFilename(res.suggestedFilename));
        }
      }
    }
  };

  const handleProbe = async () => {
    if (!isDesktop || !validation?.valid) return;
    setProbing(true);
    setProbe(null);
    try {
      if (mediaDetected) {
        const info = await apiFetchMediaFormats(backendMode, url.trim());
        setMediaInfo(info);
        if (info.valid) {
          const defaultFmt = info.formats[0];
          if (info.title) setFilename(`${info.title}.${defaultFmt?.ext || "mp4"}`);
          if (defaultFmt) setSelectedFormatId(defaultFmt.formatId);
          setCategory("videos");
        }
      } else {
        const result = await apiProbeUrl(backendMode, url.trim());
        setProbe(result);
        if (result.suggestedFilename) {
          setFilename(result.suggestedFilename);
        }
        const detectedCat =
          result.category ||
          detectCategoryFromMime(result.contentType) ||
          detectCategoryFromUrl(result.finalUrl || url.trim()) ||
          (result.suggestedFilename
            ? detectCategoryFromFilename(result.suggestedFilename)
            : "others");
        setCategory(detectedCat);
      }
    } catch (err) {
      setProbe({ valid: false, acceptsRanges: false, error: String(err) });
    } finally {
      setProbing(false);
    }
  };

  const startWithFormat = (fmt: MediaFormatOption) => {
    if (!validation?.valid || !validation.normalizedUrl || !isDesktop) return;
    const isAudio = !fmt.hasVideo;
    const targetCat: DownloadCategory = isAudio ? "music" : "videos";
    const ext = isAudio ? "mp3" : fmt.ext || "mp4";
    const baseTitle = mediaInfo?.title || filename.replace(/\.[a-zA-Z0-9]{2,5}$/, "") || "download";
    const finalName = sanitizeFilenameClient(`${baseTitle}.${ext}`);

    const scheduledIso =
      !startPaused && scheduleEnabled && scheduledLocal
        ? new Date(scheduledLocal).toISOString()
        : null;

    onConfirm(
      {
        url: validation.normalizedUrl,
        filename: finalName,
        folder: folder.trim() || defaultFolder,
        category: targetCat,
        startPaused,
        scheduledAt: scheduledIso,
        smartSort,
        formatId: fmt.formatId,
        totalBytes: fmt.filesize ?? null,
        acceptsRanges: false,
      },
      mediaInfo?.host || validation.host || "unknown"
    );
    onClose();
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validation?.valid || !validation.normalizedUrl || !validation.host || !isDesktop) return;

    const scheduledIso =
      !startPaused && scheduleEnabled && scheduledLocal
        ? new Date(scheduledLocal).toISOString()
        : null;

    onConfirm(
      {
        url: probe?.finalUrl || validation.normalizedUrl,
        filename: safeFilename,
        folder: folder.trim() || defaultFolder,
        category,
        startPaused,
        scheduledAt: scheduledIso,
        smartSort,
        formatId: mediaDetected ? selectedFormatId || null : null,
        totalBytes: estimatedBytes,
        acceptsRanges: probe?.acceptsRanges ?? false,
        etag: probe?.etag ?? null,
        lastModified: probe?.lastModified ?? null,
        contentType: probe?.contentType ?? null,
      },
      probe?.host || mediaInfo?.host || validation.host
    );
    onClose();
  };

  return (
    <div
      className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-download-title"
    >
      <div className="anim-modal flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-line bg-sidebar px-5 py-4">
          <div className="flex items-center gap-3">
            {mediaDetected ? (
              <Film className="h-4 w-4 text-accent" strokeWidth={1.75} />
            ) : (
              <Link2 className="h-4 w-4 text-ink-2" strokeWidth={1.5} />
            )}
            <div>
              <h2 id="add-download-title" className="text-sm font-medium text-ink">
                {mediaDetected ? "Video / Media detected" : "Add download"}
              </h2>
              <p className="text-xs text-ink-3">
                {mediaDetected
                  ? "Pick a resolution or expand Find Audios · Cover art embedded automatically"
                  : "HTTP and HTTPS URLs verified before saving"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Scrollable body */}
        <form onSubmit={handleSubmit} className="flex-1 space-y-4 overflow-y-auto p-5">
          {!isDesktop && (
            <div className="flex items-start gap-2 rounded-xl border border-semantic-warn/35 bg-semantic-warn-muted px-3 py-2.5 text-xs text-semantic-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              <div>
                <div className="font-medium">Zentra Engine is offline</div>
                <div className="mt-0.5 text-ink-2">
                  Run <span className="font-mono font-medium">START-ZENTRA.bat</span> to enable real downloads.
                </div>
              </div>
            </div>
          )}

          {/* URL input */}
          <div>
            <label htmlFor="download-url" className="mb-1.5 block text-xs font-medium text-ink-2">
              Download URL
            </label>
            <div className="flex items-center gap-2">
              <input
                id="download-url"
                type="text"
                autoFocus
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                placeholder="Paste YouTube, video, audio, image, or file URL"
                className="min-w-0 flex-1 rounded-lg border border-line-strong bg-base px-3 py-2 text-sm text-ink placeholder-ink-3 transition-colors focus:border-accent focus:outline-none"
              />
              {isDesktop && (
                <button
                  type="button"
                  onClick={handleProbe}
                  disabled={!validation?.valid || probing}
                  className="flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-line-strong bg-raised px-3 text-xs font-medium text-ink transition-colors hover:bg-line-strong disabled:opacity-40"
                >
                  {probing && <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} />}
                  <span>{mediaDetected ? "Detect" : "Check"}</span>
                </button>
              )}
            </div>

            {validation && !validation.valid && (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-semantic-danger/30 bg-semantic-danger-muted px-3 py-2 text-xs text-semantic-danger">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                <span>{validation.error}</span>
              </div>
            )}

            {probe?.valid && !probe.previewUrl && (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-accent-line bg-accent-muted px-3 py-2 text-xs text-accent-ink">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
                <span className="truncate">
                  Auto-detected {CATEGORY_LABELS[probe.category || category]} ·{" "}
                  <span className="font-mono text-ink">{probe.host}</span>
                  {probe.totalBytes ? ` · ${formatBytes(probe.totalBytes)}` : ""}
                </span>
              </div>
            )}

            {probe?.valid && probe.previewUrl && (
              <div className="mt-2.5 flex items-center gap-3 rounded-xl border border-accent-line bg-accent-muted/40 p-2.5">
                <img
                  src={probe.previewUrl}
                  alt=""
                  className="h-14 w-20 shrink-0 rounded-lg border border-line bg-base object-cover"
                />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-ink">
                    {probe.suggestedFilename || safeFilename}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-3">
                    {CATEGORY_LABELS[probe.category || "pictures"]}
                    {probe.totalBytes ? ` · ${formatBytes(probe.totalBytes)}` : ""}
                    {probe.host ? ` · ${probe.host}` : ""}
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1 rounded bg-accent-muted px-1.5 py-0.5 text-[10px] font-medium text-accent-ink">
                    <CheckCircle2 className="h-3 w-3" strokeWidth={1.75} />
                    {probe.isResolvedPage ? "Image found from page" : "Auto-detected"}
                  </div>
                </div>
              </div>
            )}

            {mediaInfo && !mediaInfo.valid && mediaInfo.error && (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-semantic-danger/30 bg-semantic-danger-muted px-3 py-2 text-xs text-semantic-danger">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>{formatFriendlyError(mediaInfo.error, true)}</span>
              </div>
            )}
            {probe && !probe.valid && probe.error && (
              <div className="mt-2 flex items-start gap-2 rounded-lg border border-semantic-danger/30 bg-semantic-danger-muted px-3 py-2 text-xs text-semantic-danger">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.6} />
                <span>{formatFriendlyError(probe.error, false)}</span>
              </div>
            )}

            {/* Quick safe sample buttons */}
            {!mediaDetected && (
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-ink-3">Quick test:</span>
                {SAFE_TEST_DOWNLOADS.map((sample) => (
                  <button
                    key={sample.id}
                    type="button"
                    onClick={() => {
                      setUrl(sample.url);
                      setFilename(sample.filename);
                      setCategory(sample.category);
                      setProbe(null);
                      setMediaInfo(null);
                    }}
                    className="rounded-md border border-line-strong bg-base px-2 py-1 text-[11px] text-ink-2 transition-colors hover:border-accent-line hover:bg-accent-muted hover:text-accent-ink"
                  >
                    {sample.label}{" "}
                    <span className="font-mono text-ink-3">({sample.sizeLabel})</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Connecting / Detecting status indicator */}
          {probing && (
            <div className="space-y-2 rounded-xl border border-line bg-base p-3.5">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-2 font-medium text-accent-ink">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.75} />
                  {mediaDetected
                    ? "Connecting & detecting resolutions…"
                    : "Auto-detecting file details…"}
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                <div className="anim-connecting h-full rounded-full bg-accent" />
              </div>
            </div>
          )}

          {/* Video preview card + Resolutions list + Find Audios */}
          {mediaDetected && mediaInfo?.valid && (
            <div className="space-y-3">
              {/* Thumbnail + Title + Artist strip */}
              <div className="flex items-center gap-3 rounded-xl border border-line bg-base p-2.5">
                {mediaInfo.thumbnail ? (
                  <img
                    src={mediaInfo.thumbnail}
                    alt=""
                    className="h-14 w-24 shrink-0 rounded-lg border border-line object-cover"
                  />
                ) : (
                  <div className="flex h-14 w-24 shrink-0 items-center justify-center rounded-lg border border-line bg-raised text-ink-3">
                    <Film className="h-5 w-5" strokeWidth={1.5} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-ink">
                    {mediaInfo.title || safeFilename}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-ink-3">
                    {mediaInfo.artist || mediaInfo.host}
                    {mediaInfo.durationSec ? ` · ${formatDuration(mediaInfo.durationSec)}` : ""}
                  </div>
                  <div className="mt-1 inline-flex items-center gap-1 rounded bg-accent-muted px-1.5 py-0.5 text-[10px] font-medium text-accent-ink">
                    Thumbnail & metadata included
                  </div>
                </div>
              </div>

              {/* Editable Filename for media downloads */}
              <div>
                <label htmlFor="media-filename" className="mb-1.5 block text-xs font-medium text-ink-2">
                  Filename
                </label>
                <input
                  id="media-filename"
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="Enter custom filename"
                  className="w-full rounded-lg border border-line-strong bg-base px-3 py-2 text-xs font-medium text-ink placeholder-ink-3 focus:border-accent focus:outline-none"
                />
              </div>

              {/* Exclusive Accordion: Video (top) — clicking Audio collapses Video */}
              {videoFormats.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-line bg-base">
                  <button
                    type="button"
                    onClick={() => setShowAudios(false)}
                    className="flex w-full items-center justify-between bg-sidebar px-3 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-raised/60"
                  >
                    <span className="flex items-center gap-2">
                      <Film className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                      <span>Video</span>
                      <span className="rounded-full bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
                        {videoFormats.length}
                      </span>
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-ink-3 transition-transform duration-200 ${
                        !showAudios ? "rotate-180" : ""
                      }`}
                      strokeWidth={1.5}
                    />
                  </button>

                  <div className="accordion-content" data-open={!showAudios}>
                    <div className="accordion-inner">
                      <div className="max-h-48 divide-y divide-line overflow-y-auto border-t border-line">
                        {videoFormats.map((fmt) => {
                          const active = selectedFormatId === fmt.formatId;
                          return (
                            <div
                              key={fmt.formatId}
                              onClick={() => {
                                setSelectedFormatId(fmt.formatId);
                                setCategory("videos");
                                if (mediaInfo.title) setFilename(`${mediaInfo.title}.mp4`);
                              }}
                              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-2 text-xs transition-colors ${
                                active ? "bg-accent-muted" : "hover:bg-raised/70"
                              }`}
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <span className="rounded border border-line-strong bg-card px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-2">
                                  MP4
                                </span>
                                <span className={`truncate font-medium ${active ? "text-accent-ink" : "text-ink"}`}>
                                  {fmt.label}
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2.5">
                                <span className="font-mono text-[11px] tabular-nums text-ink-2">
                                  {fmt.filesize ? formatBytes(fmt.filesize) : "Auto"}
                                </span>
                                <button
                                  type="button"
                                  title={`Download ${fmt.label}`}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    startWithFormat(fmt);
                                  }}
                                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg transition-colors hover:bg-accent-hover"
                                >
                                  <Download className="h-3.5 w-3.5" strokeWidth={2} />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Exclusive Accordion: Audio (bottom) — clicking Audio collapses Video */}
              {audioFormats.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-line bg-base">
                  <button
                    type="button"
                    onClick={() => setShowAudios(true)}
                    className="flex w-full items-center justify-between bg-sidebar px-3 py-2.5 text-xs font-medium text-ink transition-colors hover:bg-raised/60"
                  >
                    <span className="flex items-center gap-2">
                      <Music className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
                      <span>Audio</span>
                      <span className="rounded-full bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
                        {audioFormats.length}
                      </span>
                    </span>
                    <ChevronDown
                      className={`h-4 w-4 text-ink-3 transition-transform duration-200 ${
                        showAudios ? "rotate-180" : ""
                      }`}
                      strokeWidth={1.5}
                    />
                  </button>

                  <div className="accordion-content" data-open={showAudios}>
                    <div className="accordion-inner">
                      <div className="divide-y divide-line border-t border-line">
                        {audioFormats.map((fmt) => (
                          <div
                            key={fmt.formatId}
                            className="flex items-center justify-between gap-3 px-3 py-2 text-xs transition-colors hover:bg-raised/70"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="rounded border border-accent-line bg-accent-muted px-1.5 py-0.5 font-mono text-[10px] font-medium text-accent-ink">
                                {fmt.ext.toUpperCase()}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium text-ink">{fmt.label}</div>
                                <div className="text-[10px] text-ink-3">Saves to Music · with thumbnail</div>
                              </div>
                            </div>
                            <div className="flex shrink-0 items-center gap-2.5">
                              <span className="font-mono text-[11px] tabular-nums text-ink-2">
                                {fmt.filesize ? formatBytes(fmt.filesize) : "Auto"}
                              </span>
                              <button
                                type="button"
                                title={`Download ${fmt.label}`}
                                onClick={() => startWithFormat(fmt)}
                                className="flex h-7 w-7 items-center justify-center rounded-lg bg-accent text-accent-fg transition-colors hover:bg-accent-hover"
                              >
                                <Download className="h-3.5 w-3.5" strokeWidth={2} />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Save as & Category — only shown for regular files; media URLs auto-detect both */}
          {!mediaDetected && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="download-filename" className="mb-1.5 block text-xs font-medium text-ink-2">
                  Save as
                </label>
                <input
                  id="download-filename"
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="download.bin"
                  className="w-full rounded-lg border border-line-strong bg-base px-3 py-2 text-sm text-ink placeholder-ink-3 focus:border-accent focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="download-category" className="mb-1.5 block text-xs font-medium text-ink-2">
                  Category
                </label>
                <CustomSelect
                  id="download-category"
                  value={category}
                  onChange={(val) => setCategory(val)}
                  options={Object.entries(CATEGORY_LABELS).map(([key, label]) => ({
                    value: key as DownloadCategory,
                    label,
                  }))}
                />
              </div>
            </div>
          )}

          {/* Destination folder (clean short label — never exposes C:\Users\ path) */}
          <div>
            <span className="mb-1.5 block text-xs font-medium text-ink-2">
              Save to folder
            </span>
            <div className="flex items-center gap-2">
              <div className="flex flex-1 items-center gap-2.5 rounded-lg border border-line-strong bg-base px-3 py-2 text-xs text-ink">
                <FolderOpen
                  className="h-4 w-4 shrink-0 text-ink-3"
                  strokeWidth={1.5}
                />
                <span className="truncate font-medium">
                  {formatShortLocation(category, smartSort)}
                </span>
              </div>
              <span className="shrink-0 font-mono text-xs tabular-nums text-ink-2">
                {formatBytes(disk.availableBytes)} free
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-4 text-xs text-ink-2">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="start-paused-check"
                  checked={startPaused}
                  onChange={() => {
                    setStartPaused((v) => {
                      const next = !v;
                      if (next) setScheduleEnabled(false);
                      return next;
                    });
                  }}
                  ariaLabel="Add as paused"
                />
                <label htmlFor="start-paused-check" className="cursor-pointer select-none">
                  Add as paused
                </label>
              </div>

              <div className="flex items-center gap-2">
                <Checkbox
                  id="schedule-check"
                  checked={scheduleEnabled}
                  onChange={() => {
                    setScheduleEnabled((v) => {
                      const next = !v;
                      if (next) setStartPaused(false);
                      return next;
                    });
                  }}
                  ariaLabel="Schedule for later"
                />
                <label htmlFor="schedule-check" className="cursor-pointer select-none">
                  Schedule
                </label>
              </div>
            </div>

            {scheduleEnabled && !startPaused && (
              <input
                type="datetime-local"
                aria-label="Schedule date and time"
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                className="h-8 rounded-lg border border-line-strong bg-base px-2.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-line-strong bg-raised px-4 py-2 text-xs font-medium text-ink transition-colors hover:bg-line-strong"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!validation?.valid || !isDesktop}
              className="rounded-lg bg-accent px-4 py-2 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-raised disabled:text-ink-3"
            >
              {!isDesktop
                ? "Engine offline"
                : startPaused
                  ? "Save paused"
                  : scheduleEnabled
                    ? "Schedule download"
                    : "Start download"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
