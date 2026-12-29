import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FolderOpen,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { SegmentedProgressBar } from "./components/SegmentedProgressBar";
import type { DownloadItem } from "./types/download";
import {
  apiClearPendingDone,
  apiCloseDoneWindow,
  apiGetPendingDone,
} from "./utils/backend";
import { CATEGORY_LABELS, formatBytes, formatCompleteHeading } from "./utils/format";

/**
 * Plays a crisp, pleasant two-note crystal chime ("tiding!") using Web Audio API.
 * Zero external audio files required — works 100% offline.
 */
function playCompleteChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [
      { freq: 783.99, start: 0.0, dur: 0.28, gain: 0.14 }, // G5
      { freq: 1046.5, start: 0.1, dur: 0.42, gain: 0.16 }, // C6
      { freq: 1567.98, start: 0.1, dur: 0.34, gain: 0.05 }, // G6 sparkle overtone
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(n.freq, now + n.start);
      amp.gain.setValueAtTime(0.0001, now + n.start);
      amp.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.018);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);
      osc.connect(amp);
      amp.connect(ctx.destination);
      osc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.02);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 800);
  } catch {
    // Ignore audio autoplay blocks gracefully
  }
}

/**
 * Standalone floating OS completion popup (`index.html?window=done`).
 * Roomy, crisp Paper Studio card with smart file-type icons & subtle chime.
 * Never exposes raw local paths (`C:\Users\...`).
 */
export default function DonePopupApp() {
  const [items, setItems] = useState<DownloadItem[]>([]);
  const [muted, setMuted] = useState(false);
  const lastPlayedIdRef = useRef<string>("");

  const maybeChime = (list: DownloadItem[]) => {
    const newest = list[0]?.id;
    if (!newest || newest === lastPlayedIdRef.current || muted) return;
    lastPlayedIdRef.current = newest;
    playCompleteChime();
  };

  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | null = null;

    const init = async () => {
      const initial = await apiGetPendingDone();
      if (!disposed && initial.length > 0) {
        setItems(initial);
        maybeChime(initial);
      }
      unsub = await listen<DownloadItem[]>("download-complete-popup", (e) => {
        if (!disposed && Array.isArray(e.payload) && e.payload.length > 0) {
          setItems(e.payload);
          maybeChime(e.payload);
        }
      });
    };

    void init();
    return () => {
      disposed = true;
      if (unsub) unsub();
    };
  }, [muted]);

  const handleClose = async () => {
    await apiClearPendingDone();
    await apiCloseDoneWindow();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") void handleClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleOpenFile = async (path: string) => {
    try {
      await invoke("open_download_file", { path });
    } catch {
      try {
        await invoke("open_download_folder", { path });
      } catch {
        // ignore
      }
    }
    await handleClose();
  };

  const handleShowInFolder = async (path: string) => {
    try {
      await invoke("open_download_folder", { path });
    } catch {
      // ignore
    }
    await handleClose();
  };

  const primary = items[0];
  const isMultiple = items.length > 1;
  const isMediaPlayable =
    !isMultiple && (primary?.category === "videos" || primary?.category === "music");
  const isImage = !isMultiple && primary?.category === "pictures";
  const isApp = !isMultiple && primary?.category === "applications";

  const heading = isMultiple
    ? `${items.length} downloads completed`
    : primary
      ? formatCompleteHeading(primary.category)
      : "Download complete";

  const actionLabel = isMultiple
    ? "Open folder"
    : isImage
      ? "View image"
      : isMediaPlayable
        ? "Play"
        : isApp
          ? "Install"
          : "Open";

  const ActionIcon = isMultiple
    ? FolderOpen
    : isImage
      ? Eye
      : isMediaPlayable
        ? Play
        : ExternalLink;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-card text-ink">
      {/* Crisp emerald top accent strip */}
      <div className="h-1 w-full shrink-0 bg-accent" />

      {/* Draggable header */}
      <div
        data-tauri-drag-region
        className="flex items-start justify-between gap-4 px-7 pb-3 pt-6"
      >
        <div data-tauri-drag-region className="flex items-center gap-3.5">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-accent-line bg-accent-muted">
            <CheckCircle2 className="h-6 w-6 text-accent" strokeWidth={2.1} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[19px] font-semibold tracking-tight text-ink">
              {heading}
            </h1>
            <p className="mt-0.5 text-xs text-ink-3">
              {primary && !isMultiple
                ? `${CATEGORY_LABELS[primary.category]} · Saved & ready`
                : "All files merged and ready"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMuted((m) => !m)}
            aria-label={muted ? "Unmute chime" : "Mute chime"}
            title={muted ? "Chime muted" : "Chime on"}
            className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            {muted ? (
              <VolumeX className="h-4 w-4" strokeWidth={1.7} />
            ) : (
              <Volume2 className="h-4 w-4" strokeWidth={1.7} />
            )}
          </button>
          <button
            type="button"
            onClick={() => void handleClose()}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Main file card */}
      <div className="min-h-0 flex-1 overflow-y-auto px-7 py-2">
        {primary && !isMultiple ? (
          <div className="space-y-3 rounded-2xl border border-line bg-base p-4">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate text-[14px] font-medium text-ink">
                {primary.safeFilename}
              </span>
              <span className="shrink-0 rounded-md border border-line-strong bg-card px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink-2">
                {formatBytes(primary.totalBytes || primary.downloadedBytes)}
              </span>
            </div>
            <SegmentedProgressBar progress={100} status="completed" />
          </div>
        ) : (
          <div className="space-y-2">
            {items.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-line bg-base px-3.5 py-2.5 text-xs"
              >
                <span className="truncate font-medium text-ink">{item.safeFilename}</span>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-accent-ink">
                  {formatBytes(item.totalBytes || item.downloadedBytes)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer actions */}
      <footer className="flex h-16 shrink-0 items-center justify-between border-t border-line bg-sidebar px-7">
        <div className="flex items-center gap-2 text-xs font-medium text-ink-2">
          <BrandLogo size={20} />
          <span>Zentra</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleClose()}
            className="h-9 rounded-xl border border-line-strong bg-card px-4 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            Close
          </button>
          {primary && !isMultiple && (
            <button
              type="button"
              onClick={() => void handleShowInFolder(primary.destination)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line-strong bg-card px-3.5 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
            >
              <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
              Folder
            </button>
          )}
          {primary && (
            <button
              type="button"
              onClick={() =>
                isMultiple
                  ? void handleShowInFolder(primary.destination)
                  : void handleOpenFile(primary.destination)
              }
              className="inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
            >
              <ActionIcon className="h-3.5 w-3.5" strokeWidth={1.9} />
              {actionLabel}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
