import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  FileText,
  Film,
  FolderOpen,
  Gamepad2,
  Image as ImageIcon,
  Music,
  Package,
  Play,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { SegmentedProgressBar } from "./components/SegmentedProgressBar";
import type { DownloadCategory, DownloadItem } from "./types/download";
import {
  apiClearPendingDone,
  apiCloseDoneWindow,
  apiGetPendingDone,
} from "./utils/backend";
import { CATEGORY_LABELS, formatBytes, formatCompleteHeading } from "./utils/format";

/**
 * Plays a rich, tactile completion sound using Web Audio API:
 *   1) Subtle airy "whoosh / shimmer" filtered noise burst
 *   2) Warm major-chord arpeggio (F5 -> A5 -> C6 -> F6) with soft harmonic shimmer
 * Zero external audio files — works 100% offline inside Tauri.
 */
function playCompleteChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const master = ctx.createGain();
    master.gain.setValueAtTime(0.85, now);
    master.connect(ctx.destination);

    // 1) Airy shimmer / soft tactile noise sweep
    const noiseDur = 0.22;
    const sampleCount = Math.floor(ctx.sampleRate * noiseDur);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.sin((i / sampleCount) * Math.PI);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.setValueAtTime(1.6, now);
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(5200, now + noiseDur);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, now);
    noiseGain.gain.linearRampToValueAtTime(0.075, now + 0.045);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + noiseDur);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.start(now);
    noise.stop(now + noiseDur + 0.02);

    // 2) Warm layered chord arpeggio (F5 -> A5 -> C6 -> F6)
    const notes = [
      { freq: 698.46, start: 0.0, dur: 0.34, gain: 0.13, type: "triangle" as OscillatorType }, // F5
      { freq: 880.0, start: 0.065, dur: 0.38, gain: 0.12, type: "sine" as OscillatorType }, // A5
      { freq: 1046.5, start: 0.125, dur: 0.48, gain: 0.14, type: "triangle" as OscillatorType }, // C6
      { freq: 1396.91, start: 0.185, dur: 0.62, gain: 0.1, type: "sine" as OscillatorType }, // F6 sparkle
      { freq: 2093.0, start: 0.19, dur: 0.42, gain: 0.035, type: "sine" as OscillatorType }, // C7 airy harmonic
    ];

    for (const n of notes) {
      const osc = ctx.createOscillator();
      const detuneOsc = ctx.createOscillator();
      const amp = ctx.createGain();

      osc.type = n.type;
      osc.frequency.setValueAtTime(n.freq, now + n.start);

      detuneOsc.type = "sine";
      detuneOsc.frequency.setValueAtTime(n.freq * 1.003, now + n.start);

      const detuneGain = ctx.createGain();
      detuneGain.gain.setValueAtTime(0.32, now + n.start);

      amp.gain.setValueAtTime(0.0001, now + n.start);
      amp.gain.exponentialRampToValueAtTime(n.gain, now + n.start + 0.02);
      amp.gain.exponentialRampToValueAtTime(0.0001, now + n.start + n.dur);

      osc.connect(amp);
      detuneOsc.connect(detuneGain);
      detuneGain.connect(amp);
      amp.connect(master);

      osc.start(now + n.start);
      detuneOsc.start(now + n.start);
      osc.stop(now + n.start + n.dur + 0.03);
      detuneOsc.stop(now + n.start + n.dur + 0.03);
    }

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 1050);
  } catch {
    // Ignore audio autoplay blocks gracefully
  }
}

function getCategoryIcon(category?: DownloadCategory) {
  switch (category) {
    case "pictures":
      return ImageIcon;
    case "videos":
      return Film;
    case "music":
      return Music;
    case "documents":
      return FileText;
    case "games":
      return Gamepad2;
    case "applications":
      return Package;
    default:
      return FileText;
  }
}

/**
 * Standalone floating OS completion popup (`index.html?window=done`).
 * Elevated Paper Studio card with soft emerald header wash, file-type emblem,
 * crisp metadata chips, and a warm airy completion sound.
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
  const PrimaryFileIcon = getCategoryIcon(primary?.category);
  const extLabel = primary?.safeFilename.includes(".")
    ? primary.safeFilename.split(".").pop()?.toUpperCase().slice(0, 6)
    : undefined;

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
      {/* Crisp emerald top accent bar */}
      <div className="h-1.5 w-full shrink-0 bg-accent" />

      {/* Draggable header with soft Paper Studio emerald wash */}
      <div
        data-tauri-drag-region
        className="flex items-start justify-between gap-4 border-b border-line/70 bg-gradient-to-b from-accent-muted/70 via-card to-card px-7 pb-4 pt-5"
      >
        <div data-tauri-drag-region className="flex items-center gap-4">
          <div className="anim-modal relative flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-accent-line bg-card shadow-sm ring-4 ring-accent-muted">
            <CheckCircle2 className="h-6 w-6 text-accent" strokeWidth={2.2} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[19px] font-semibold leading-snug tracking-tight text-ink">
              {heading}
            </h1>
            <p className="mt-0.5 flex items-center gap-1.5 text-xs text-ink-3">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-accent" />
              {primary && !isMultiple
                ? `Saved in ${CATEGORY_LABELS[primary.category]} · Ready to open`
                : "All files merged and ready"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              if (muted) {
                setMuted(false);
                playCompleteChime();
              } else {
                setMuted(true);
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              playCompleteChime();
            }}
            aria-label={muted ? "Unmute chime" : "Mute chime"}
            title={muted ? "Unmute sound" : "Mute sound (right-click to preview)"}
            className="rounded-lg border border-transparent p-1.5 text-ink-3 transition-colors hover:border-line hover:bg-base hover:text-ink"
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
            className="rounded-lg border border-transparent p-1.5 text-ink-3 transition-colors hover:border-line hover:bg-base hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>
      </div>

      {/* Main file card */}
      <div className="min-h-0 flex-1 overflow-y-auto px-7 py-3.5">
        {primary && !isMultiple ? (
          <div className="space-y-3 rounded-2xl border border-line-strong/80 bg-base p-4 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent-line/70 bg-accent-muted text-accent-ink">
                <PrimaryFileIcon className="h-5 w-5" strokeWidth={1.8} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] font-semibold text-ink">
                  {primary.safeFilename}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-ink-3">
                  {primary.host}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {extLabel && (
                  <span className="rounded-md border border-accent-line/70 bg-accent-muted px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent-ink">
                    {extLabel}
                  </span>
                )}
                <span className="rounded-md border border-line-strong bg-card px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink-2">
                  {formatBytes(primary.totalBytes || primary.downloadedBytes)}
                </span>
              </div>
            </div>
            <div className="space-y-1.5">
              <SegmentedProgressBar progress={100} status="completed" />
              <div className="flex items-center justify-between text-[11px] text-ink-3">
                <span>Verified & saved</span>
                <span className="font-mono font-medium text-accent-ink">100%</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {items.slice(0, 4).map((item) => {
              const Icon = getCategoryIcon(item.category);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-xl border border-line bg-base px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.8} />
                    <span className="truncate font-medium text-ink">{item.safeFilename}</span>
                  </div>
                  <span className="shrink-0 font-mono text-[11px] tabular-nums text-accent-ink">
                    {formatBytes(item.totalBytes || item.downloadedBytes)}
                  </span>
                </div>
              );
            })}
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
            className="zf-press h-9 rounded-xl border border-line-strong bg-card px-4 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            Close
          </button>
          {primary && !isMultiple && (
            <button
              type="button"
              onClick={() => void handleShowInFolder(primary.destination)}
              className="zf-press inline-flex h-9 items-center gap-1.5 rounded-xl border border-line-strong bg-card px-3.5 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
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
              className="zf-press inline-flex h-9 items-center gap-2 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-fg shadow-sm transition-colors hover:bg-accent-hover"
            >
              <ActionIcon className="h-3.5 w-3.5" strokeWidth={2} />
              {actionLabel}
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
