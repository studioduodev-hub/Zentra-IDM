import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { CheckCircle2, FolderOpen, Play, X } from "lucide-react";
import { BrandLogo } from "./components/BrandLogo";
import { SegmentedProgressBar } from "./components/SegmentedProgressBar";
import type { DownloadItem } from "./types/download";
import {
  apiClearPendingDone,
  apiCloseDoneWindow,
  apiGetPendingDone,
} from "./utils/backend";
import { formatBytes, formatCompleteHeading } from "./utils/format";

/**
 * Standalone floating OS completion popup (`index.html?window=done`).
 * Appears on top of any app when a download finishes — WITHOUT pulling the
 * giant main Zentra window up over YouTube/browsers.
 * Never shows raw local paths (`C:\Users\...`).
 */
export default function DonePopupApp() {
  const [items, setItems] = useState<DownloadItem[]>([]);

  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | null = null;

    const init = async () => {
      const initial = await apiGetPendingDone();
      if (!disposed && initial.length > 0) {
        setItems(initial);
      }
      unsub = await listen<DownloadItem[]>("download-complete-popup", (e) => {
        if (!disposed && Array.isArray(e.payload)) {
          setItems(e.payload);
        }
      });
    };

    void init();
    return () => {
      disposed = true;
      if (unsub) unsub();
    };
  }, []);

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

  const handleOpenFolder = async (path: string) => {
    try {
      await invoke("open_download_folder", { path });
    } catch {
      // ignore
    }
    await handleClose();
  };

  const primary = items[0];
  const isMultiple = items.length > 1;
  const heading = isMultiple
    ? `${items.length} downloads completed`
    : primary
      ? formatCompleteHeading(primary.category)
      : "Download complete";

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-card text-ink">
      {/* Draggable minimalist top accent header */}
      <div
        data-tauri-drag-region
        className="flex items-start justify-between gap-3 px-6 pb-2 pt-5"
      >
        <div data-tauri-drag-region className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent-line bg-accent-muted">
            <CheckCircle2 className="h-5 w-5 text-accent" strokeWidth={2} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[16px] font-semibold tracking-tight text-ink">
              {heading}
            </h1>
            <p className="mt-0.5 text-[11.5px] text-ink-3">
              Merged and ready · Zentra
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleClose()}
          aria-label="Close"
          className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.7} />
        </button>
      </div>

      {/* Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-2">
        {primary && !isMultiple ? (
          <div className="space-y-2.5 rounded-xl border border-line bg-base p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="truncate text-[13px] font-medium text-ink">
                {primary.safeFilename}
              </span>
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                {formatBytes(primary.totalBytes || primary.downloadedBytes)}
              </span>
            </div>
            <SegmentedProgressBar progress={100} status="completed" />
          </div>
        ) : (
          <div className="space-y-1.5">
            {items.slice(0, 4).map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-base px-3 py-2 text-xs"
              >
                <span className="truncate font-medium text-ink">{item.safeFilename}</span>
                <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-accent-ink">
                  Complete
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <footer className="flex h-14 shrink-0 items-center justify-between border-t border-line bg-sidebar px-6">
        <div className="flex items-center gap-2 text-[11px] text-ink-3">
          <BrandLogo size={18} />
          <span>Zentra</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleClose()}
            className="h-8 rounded-lg border border-line-strong bg-card px-3.5 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            Close
          </button>
          {primary && (
            <button
              type="button"
              onClick={() => void handleOpenFolder(primary.destination)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
            >
              {isMultiple ? (
                <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.8} />
              ) : (
                <Play className="h-3.5 w-3.5" strokeWidth={1.8} />
              )}
              Open
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
