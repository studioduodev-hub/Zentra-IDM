import React from "react";
import type { DownloadSegment, DownloadStatus } from "../types/download";

interface SegmentedProgressBarProps {
  /** Overall download progress from 0 to 100. */
  progress: number;
  status: DownloadStatus;
  /** Optional real byte-range segments from the engine. */
  segments?: DownloadSegment[];
  /** Compact height for pop-up lists. */
  compact?: boolean;
  /** Number of minimalist visual cells while downloading (default 8). */
  cellCount?: number;
}

/**
 * Simple, minimalist 8-cell segmented progress bar (Paper Studio × 8-Cell Merge):
 * - While downloading/paused: 8 crisp rectangular cells (cute 3px corners) fill
 *   independently in warm amber (or muted amber when paused).
 * - When complete: gaps close seamlessly and all 8 cells fuse into ONE solid
 *   forest-emerald rectangular bar that stays permanently visible in the row.
 */
export const SegmentedProgressBar: React.FC<SegmentedProgressBarProps> = ({
  progress,
  status,
  segments,
  compact = false,
  cellCount = 8,
}) => {
  const clamped = Math.max(0, Math.min(100, progress));
  const isComplete = status === "completed";
  const isPaused = status === "paused";
  const heightClass = compact ? "h-2" : "h-2.5";

  // Build simple per-cell fill percentages (0..100).
  const cellPcts: number[] = React.useMemo(() => {
    if (isComplete) return Array(cellCount).fill(100);

    if (segments && segments.length > 0) {
      return Array.from({ length: cellCount }, (_, idx) => {
        const startRatio = idx / cellCount;
        const endRatio = (idx + 1) / cellCount;
        const segStart = Math.floor(startRatio * segments.length);
        const segEnd = Math.max(
          segStart + 1,
          Math.ceil(endRatio * segments.length)
        );
        let done = 0;
        let total = 0;
        for (let s = segStart; s < Math.min(segments.length, segEnd); s++) {
          const seg = segments[s];
          const len = Math.max(1, seg.end - seg.start + 1);
          done += Math.min(len, Math.max(0, seg.downloaded));
          total += len;
        }
        return total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
      });
    }

    // Smooth fallback when server doesn't expose chunk breakdown
    const totalFill = (clamped / 100) * cellCount;
    return Array.from({ length: cellCount }, (_, idx) => {
      const cellFill = Math.max(0, Math.min(1, totalFill - idx));
      return Math.round(cellFill * 100);
    });
  }, [cellCount, clamped, isComplete, segments]);

  const fillColor = isComplete
    ? "bg-accent"
    : isPaused
      ? "bg-semantic-warn/75"
      : "bg-semantic-warn";

  return (
    <div
      className={`relative flex w-full items-center overflow-hidden ${heightClass} ${
        isComplete ? "gap-0 rounded-[3px] anim-merge-bar" : "gap-[3px]"
      }`}
      style={{
        transition: "gap 320ms cubic-bezier(0.24, 1, 0.4, 1)",
      }}
      role="progressbar"
      aria-valuenow={isComplete ? 100 : clamped}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      {cellPcts.map((pct, idx) => {
        const radiusClass = isComplete
          ? idx === 0
            ? "rounded-l-[3px]"
            : idx === cellCount - 1
              ? "rounded-r-[3px]"
              : "rounded-none"
          : "rounded-[3px]";

        return (
          <div
            key={idx}
            className={`relative h-full flex-1 overflow-hidden ${radiusClass} ${
              isComplete ? "bg-accent" : "border border-ink/[0.07] bg-raised"
            }`}
            style={{
              transition:
                "border-radius 320ms cubic-bezier(0.24, 1, 0.4, 1), background-color 280ms ease, border-color 240ms ease",
            }}
          >
            <div
              className={`h-full ${fillColor} ${isComplete ? "rounded-none" : "rounded-[2px]"}`}
              style={{
                width: `${pct}%`,
                transition:
                  "width 320ms cubic-bezier(0.24, 1, 0.4, 1), background-color 280ms ease",
              }}
            />
          </div>
        );
      })}
    </div>
  );
};
