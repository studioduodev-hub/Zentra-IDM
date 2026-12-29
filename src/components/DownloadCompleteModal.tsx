import React, { useEffect } from "react";
import {
  CheckCircle2,
  ExternalLink,
  Film,
  Folder,
  FolderOpen,
  FileText,
  Gamepad2,
  Image as ImageIcon,
  Music,
  Package,
  X,
} from "lucide-react";
import type { DownloadCategory, DownloadItem } from "../types/download";
import {
  formatBytes,
  formatCompleteHeading,
  formatShortLocation,
  formatSpeed,
  getProgressPercent,
} from "../utils/format";
import { SegmentedProgressBar } from "./SegmentedProgressBar";

interface DownloadCompleteModalProps {
  completedItems: DownloadItem[];
  activeItems: DownloadItem[];
  smartSort: boolean;
  onOpen: (item: DownloadItem) => void;
  onShowInFolder: (item: DownloadItem) => void;
  onClose: () => void;
}

const getCategoryIcon = (category: DownloadCategory) => {
  switch (category) {
    case "applications":
      return Package;
    case "videos":
      return Film;
    case "pictures":
      return ImageIcon;
    case "music":
      return Music;
    case "documents":
      return FileText;
    case "games":
      return Gamepad2;
    default:
      return Folder;
  }
};

/**
 * Big, calm, minimalist top-center completion popup (Concept 04 — Paper Studio).
 * - Never tucked into a corner; drops cleanly from top-center.
 * - Handles BOTH a single finished download AND multiple active/completed
 *   downloads together inside one uncluttered card.
 * - Never displays personal C:\Users\... paths.
 */
export const DownloadCompleteModal: React.FC<DownloadCompleteModalProps> = ({
  completedItems,
  activeItems,
  smartSort,
  onOpen,
  onShowInFolder,
  onClose,
}) => {
  const isOpen = completedItems.length > 0;

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isMulti = completedItems.length > 1 || activeItems.length > 0;
  const primary = completedItems[0];
  const heading = isMulti
    ? activeItems.length > 0
      ? `${activeItems.length} in progress · ${completedItems.length} completed`
      : `${completedItems.length} downloads completed`
    : formatCompleteHeading(primary.category);

  return (
    <div
      className="anim-backdrop fixed inset-0 z-[80] flex items-start justify-center px-4 pt-12 sm:pt-16"
      role="dialog"
      aria-modal="true"
      aria-labelledby="download-complete-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-popup-top w-full max-w-[540px] overflow-hidden rounded-xl border border-line-strong bg-card shadow-modal">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-7 pt-6">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-accent-line bg-accent-muted text-accent">
              <CheckCircle2 className="h-5 w-5" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <h2
                id="download-complete-title"
                className="text-[18px] font-semibold leading-snug tracking-[-0.015em] text-ink"
              >
                {heading}
              </h2>
              {!isMulti ? (
                <p className="mt-0.5 truncate font-mono text-[11.5px] text-ink-3" title={primary.safeFilename}>
                  {primary.safeFilename} · {formatBytes(primary.totalBytes ?? primary.downloadedBytes)}
                </p>
              ) : (
                <p className="mt-0.5 text-xs text-ink-3">
                  Saved cleanly in {formatShortLocation(primary.category, smartSort)}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="shrink-0 rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.7} />
          </button>
        </div>

        {/* Body */}
        {!isMulti ? (
          <div className="px-7 pt-5">
            {/* Permanent merged solid emerald rectangular bar (cute 3px corners) */}
            <SegmentedProgressBar progress={100} status="completed" />
            <div className="mt-2.5 flex items-center justify-between text-xs text-ink-3">
              <span>Saved in {formatShortLocation(primary.category, smartSort)}</span>
              <span className="font-mono text-[11px] text-accent-ink">Complete</span>
            </div>
          </div>
        ) : (
          <div className="mt-4 max-h-[260px] space-y-2 overflow-y-auto px-7">
            {completedItems.map((item) => {
              const Icon = getCategoryIcon(item.category);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-base px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-accent" strokeWidth={1.7} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-ink" title={item.safeFilename}>
                        {item.safeFilename}
                      </div>
                      <div className="mt-1.5 w-full max-w-[200px]">
                        <SegmentedProgressBar progress={100} status="completed" compact />
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onShowInFolder(item)}
                      title="Show in folder"
                      aria-label={`Show ${item.safeFilename} in folder`}
                      className="zf-press rounded-md p-1.5 text-ink-3 hover:bg-raised hover:text-ink"
                    >
                      <FolderOpen className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpen(item)}
                      title="Open"
                      aria-label={`Open ${item.safeFilename}`}
                      className="zf-press rounded-md p-1.5 text-accent-ink hover:bg-accent-muted"
                    >
                      <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
                    </button>
                  </div>
                </div>
              );
            })}

            {activeItems.slice(0, 4).map((item) => {
              const Icon = getCategoryIcon(item.category);
              const pct = getProgressPercent(item.downloadedBytes, item.totalBytes);
              return (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-base/70 px-3.5 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-semantic-warn" strokeWidth={1.7} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-ink" title={item.safeFilename}>
                        {item.safeFilename}
                      </div>
                      <div className="mt-1.5 w-full max-w-[200px]">
                        <SegmentedProgressBar
                          progress={pct}
                          status="downloading"
                          segments={item.segments}
                          compact
                        />
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[10.5px] tabular-nums text-ink-3">
                    <div className="font-medium text-semantic-warn">{pct}%</div>
                    <div>{formatSpeed(item.speedBytesPerSec)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer actions */}
        <div className="mt-6 flex items-center justify-end gap-2 border-t border-line bg-sidebar px-7 py-4">
          <button
            type="button"
            onClick={onClose}
            className="zf-press h-9 rounded-lg px-4 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            Close
          </button>
          {!isMulti && (
            <>
              <button
                type="button"
                onClick={() => {
                  onShowInFolder(primary);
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
                  onOpen(primary);
                  onClose();
                }}
                className="zf-press flex h-9 items-center gap-1.5 rounded-lg bg-accent px-5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
              >
                <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.9} />
                <span>Open</span>
              </button>
            </>
          )}
          {isMulti && (
            <button
              type="button"
              onClick={onClose}
              className="zf-press h-9 rounded-lg bg-accent px-5 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
            >
              Done
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
