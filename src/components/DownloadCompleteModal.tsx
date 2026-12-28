import React, { useEffect } from "react";
import { CheckCircle2, ExternalLink, FolderOpen, X } from "lucide-react";
import type { DownloadItem } from "../types/download";
import {
  formatBytes,
  formatCompleteHeading,
  formatShortLocation,
} from "../utils/format";

interface DownloadCompleteModalProps {
  item: DownloadItem | null;
  smartSort: boolean;
  onOpen: (item: DownloadItem) => void;
  onShowInFolder: (item: DownloadItem) => void;
  onClose: () => void;
}

/**
 * Clean, spacious completion popup shown when a download finishes.
 * Never displays personal C:\Users\... paths — only filename, size, and
 * clean short folder label (e.g. "Zentra / Music").
 */
export const DownloadCompleteModal: React.FC<DownloadCompleteModalProps> = ({
  item,
  smartSort,
  onOpen,
  onShowInFolder,
  onClose,
}) => {
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!item) return null;

  const heading = formatCompleteHeading(item.category);
  const shortFolder = formatShortLocation(item.category, smartSort);

  return (
    <div
      className="anim-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-complete-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal w-full max-w-[460px] overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
        {/* Top bar */}
        <div className="flex items-start justify-between gap-3 px-6 pt-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-accent-line bg-accent-muted text-accent">
              <CheckCircle2 className="h-6 w-6" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h2
                id="download-complete-title"
                className="text-[17px] font-semibold leading-snug tracking-[-0.01em] text-ink"
              >
                {heading}
              </h2>
              <p className="mt-0.5 text-xs text-ink-3">
                Ready to play or open
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Clean file summary (NO C:\Users\ path!) */}
        <div className="mx-6 mt-5 rounded-xl border border-line bg-base px-4 py-3.5">
          <div
            className="line-clamp-2 text-[13px] font-medium leading-snug text-ink"
            title={item.safeFilename}
          >
            {item.safeFilename}
          </div>
          <div className="mt-2 flex items-center justify-between gap-3 text-xs text-ink-3">
            <span>Saved in {shortFolder}</span>
            <span className="shrink-0 font-mono tabular-nums text-ink-2">
              {formatBytes(item.totalBytes ?? item.downloadedBytes)}
            </span>
          </div>
        </div>

        {/* Actions */}
        <div className="mt-6 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-sidebar px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="zf-press h-9 rounded-lg px-4 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              onShowInFolder(item);
              onClose();
            }}
            className="zf-press flex h-9 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-4 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            <FolderOpen className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.7} />
            <span>Show in folder</span>
          </button>
          <button
            type="button"
            onClick={() => {
              onOpen(item);
              onClose();
            }}
            className="zf-press flex h-9 items-center gap-1.5 rounded-lg bg-accent px-5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
          >
            <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.9} />
            <span>Open</span>
          </button>
        </div>
      </div>
    </div>
  );
};
