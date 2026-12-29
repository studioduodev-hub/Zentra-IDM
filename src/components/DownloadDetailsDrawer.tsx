import React from "react";
import {
  Activity,
  AlertCircle,
  CheckCircle2,
  FolderOpen,
  Lock,
  Pause,
  Play,
  RotateCcw,
  Square,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { CpuMonitorWidget } from "./CpuMonitorWidget";
import { CustomSelect } from "./Dropdown";
import { SpeedMonitorWidget } from "./SpeedMonitorWidget";
import type { DownloadCategory, DownloadItem, SpeedScaleMode, UiMode } from "../types/download";
import {
  CATEGORY_LABELS,
  formatBytes,
  formatEta,
  formatShortLocation,
  formatSpeed,
  getProgressPercent,
  isPermissionBlockedError,
} from "../utils/format";

export interface PanelActivity {
  action: "paused" | "resumed" | "stopped-all" | "removed" | "info";
  title: string;
  description: string;
  items: string[];
  timestamp: string;
}

interface DownloadDetailsDrawerProps {
  isOpen: boolean;
  item: DownloadItem | null;
  activity: PanelActivity | null;
  counts: {
    all: number;
    active: number;
    queue: number;
    completed: number;
    failed: number;
    aggregateSpeed: number;
  };
  cpuSamples: number[];
  cpuPercent: number;
  cpuCoreCount?: number;
  speedSamplesKbps: number[];
  speedCurrentKbps: number;
  speedScaleMode: SpeedScaleMode;
  uiMode: UiMode;
  isDesktop: boolean;
  onClose: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onStopAll: () => void;
  onOpenFolder: (path: string) => void;
  onCategoryChange: (id: string, category: DownloadCategory) => void;
}

const ACTION_META: Record<
  PanelActivity["action"],
  { icon: LucideIcon; color: string; bg: string }
> = {
  paused: { icon: Pause, color: "text-semantic-warn", bg: "bg-semantic-warn-muted border-semantic-warn/30" },
  resumed: { icon: Play, color: "text-accent-ink", bg: "bg-accent-muted border-accent-line" },
  "stopped-all": { icon: Square, color: "text-semantic-warn", bg: "bg-semantic-warn-muted border-semantic-warn/30" },
  removed: { icon: Trash2, color: "text-semantic-danger", bg: "bg-semantic-danger-muted border-semantic-danger/30" },
  info: { icon: Activity, color: "text-accent-ink", bg: "bg-accent-muted border-accent-line" },
};

export const DownloadDetailsDrawer: React.FC<DownloadDetailsDrawerProps> = ({
  isOpen,
  item,
  activity,
  counts,
  cpuSamples,
  cpuPercent,
  cpuCoreCount,
  speedSamplesKbps,
  speedCurrentKbps,
  speedScaleMode,
  uiMode,
  isDesktop,
  onClose,
  onPause,
  onResume,
  onRetry,
  onRemove,
  onStopAll,
  onOpenFolder,
  onCategoryChange,
}) => {
  if (!isOpen) return null;

  const progress = item
    ? item.status === "completed"
      ? 100
      : getProgressPercent(item.downloadedBytes, item.totalBytes)
    : 0;

  const actMeta = activity ? ACTION_META[activity.action] : null;
  const ActIcon = actMeta?.icon;

  return (
    <>
      {/* Backdrop shown only on narrow viewports where the drawer overlays */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1px] xl:hidden"
      />
      <aside
        aria-label="Detail panel"
        className="anim-drawer fixed inset-y-2 right-2 z-40 flex w-[min(340px,calc(100vw-16px))] flex-col overflow-hidden rounded-2xl border border-line-strong bg-sidebar shadow-modal xl:static xl:z-auto xl:h-full xl:w-[340px] xl:shrink-0 xl:shadow-panel"
      >
      {/* Header (aligned on 44px line with top bar & sidebar) */}
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-line px-3.5">
        <div className="min-w-0">
          <div className="truncate text-[13px] font-medium text-ink" title={item?.safeFilename}>
            {item ? item.safeFilename : activity?.title ?? "Transfer details"}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close detail panel"
          className="rounded-lg p-1 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
        >
          <X className="h-4 w-4" strokeWidth={1.5} />
        </button>
      </div>

      {/* Scrollable body — details/progress/activity cleanly at top */}
      <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">

        {/* Recent action feedback card (triggered by Pause / Resume / Remove / Stop All) */}
        {activity && ActIcon && actMeta && (
          <div className={`rounded-xl border p-3.5 ${actMeta.bg}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-ink">
                <ActIcon className={`h-4 w-4 shrink-0 ${actMeta.color}`} strokeWidth={1.75} />
                <span>{activity.title}</span>
              </div>
              <span className="shrink-0 font-mono text-[10px] text-ink-3">
                {activity.timestamp}
              </span>
            </div>
            <p className="mt-1.5 break-all leading-relaxed text-ink-2">{activity.description}</p>
            {activity.items.length > 0 && (
              <ul className="mt-2.5 space-y-1 border-t border-line pt-2">
                {activity.items.slice(0, 6).map((name, i) => (
                  <li key={`${name}-${i}`} className="break-all font-mono text-[11px] text-ink-2">
                    · {name}
                  </li>
                ))}
                {activity.items.length > 6 && (
                  <li className="text-[11px] text-ink-3">
                    +{activity.items.length - 6} more item(s)
                  </li>
                )}
              </ul>
            )}
          </div>
        )}

        {/* Selected item details */}
        {item ? (
          <>
            <div className="rounded-xl border border-line bg-card p-4">
              {(() => {
                const isConnecting =
                  item.status === "downloading" && item.downloadedBytes === 0 && !item.totalBytes;
                return (
                  <>
                    <div className="mb-2 flex items-center justify-between">
                      <span className="capitalize text-ink-2">
                        {isConnecting ? "Connecting…" : item.status}
                      </span>
                      <span className="font-mono font-medium tabular-nums text-ink">
                        {isConnecting ? "—" : `${progress}%`}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-raised">
                      {isConnecting ? (
                        <div className="anim-connecting h-full rounded-full bg-accent" />
                      ) : (
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            item.status === "failed"
                              ? "bg-semantic-danger"
                              : item.status === "paused"
                                ? "bg-semantic-warn"
                                : "bg-accent"
                          }`}
                          style={{ width: `${progress}%` }}
                        />
                      )}
                    </div>
                    <div className="mt-3.5 grid grid-cols-2 gap-3">
                      <div>
                        <div className="text-ink-3">Downloaded</div>
                        <div className="mt-0.5 font-mono tabular-nums text-ink">
                          {formatBytes(item.downloadedBytes)}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-3">Total size</div>
                        <div className="mt-0.5 font-mono tabular-nums text-ink">
                          {isConnecting ? "Connecting" : formatBytes(item.totalBytes)}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-3">Speed</div>
                        <div className="mt-0.5 font-mono tabular-nums text-accent-ink">
                          {item.status === "downloading" ? formatSpeed(item.speedBytesPerSec) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-ink-3">Time left</div>
                        <div className="mt-0.5 font-mono tabular-nums text-ink">
                          {item.status === "downloading"
                            ? formatEta(item.totalBytes, item.downloadedBytes, item.speedBytesPerSec)
                            : "—"}
                        </div>
                      </div>
                    </div>
                  </>
                );
              })()}
            </div>

            {uiMode === "power" && item.segments && item.segments.length > 1 && item.status !== "completed" && (
              <div className="rounded-xl border border-line bg-card p-3.5">
                <div className="mb-2.5 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-ink-2">
                    Parallel connections
                  </span>
                  <span className="font-mono tabular-nums text-ink-3">
                    {item.segments.length} chunks
                  </span>
                </div>
                <div className="space-y-1.5">
                  {item.segments.map((seg) => {
                    const segTotal = Math.max(1, seg.end - seg.start + 1);
                    const segPct = Math.min(100, Math.round((seg.downloaded / segTotal) * 100));
                    return (
                      <div key={seg.index} className="flex items-center gap-2 text-[10px]">
                        <span className="w-6 shrink-0 font-mono text-ink-3">
                          C{seg.index + 1}
                        </span>
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-raised">
                          <div
                            className={`h-full rounded-full transition-[width] duration-200 ${
                              item.status === "paused"
                                ? "bg-semantic-warn"
                                : seg.status === "completed"
                                  ? "bg-accent"
                                  : "bg-accent"
                            }`}
                            style={{ width: `${segPct}%` }}
                          />
                        </div>
                        <span className="w-8 shrink-0 text-right font-mono tabular-nums text-ink-2">
                          {segPct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {item.status === "failed" && item.errorMessage && (() => {
              const blocked = isPermissionBlockedError(item.errorCode, item.errorMessage);
              if (blocked) {
                return (
                  <div className="rounded-xl border border-line-strong bg-card p-3.5 text-ink">
                    <div className="mb-1 flex items-center gap-1.5 font-medium text-ink">
                      <Lock className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.7} />
                      <span>Not allowed by site</span>
                    </div>
                    <p className="leading-relaxed text-ink-2">
                      {item.errorMessage}
                    </p>
                  </div>
                );
              }
              return (
                <div className="rounded-xl border border-semantic-danger/30 bg-semantic-danger-muted p-3 text-semantic-danger">
                  <div className="mb-1 flex items-center gap-1.5 font-medium">
                    <AlertCircle className="h-4 w-4" strokeWidth={1.5} />
                    <span>{item.errorCode ?? "Error"}</span>
                  </div>
                  <p className="leading-relaxed text-ink-2">{item.errorMessage}</p>
                </div>
              );
            })()}

            <div className={item.status === "failed" && isPermissionBlockedError(item.errorCode, item.errorMessage) ? "grid grid-cols-1 gap-2" : "grid grid-cols-2 gap-2"}>
              {item.status === "downloading" ? (
                <button
                  type="button"
                  onClick={() => onPause(item.id)}
                  className="flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-raised py-2 font-medium text-ink transition-colors hover:bg-line-strong"
                >
                  <Pause className="h-4 w-4 text-ink-2" strokeWidth={1.5} />
                  Pause
                </button>
              ) : item.status === "failed" && isPermissionBlockedError(item.errorCode, item.errorMessage) ? null : item.status === "failed" ? (
                <button
                  type="button"
                  onClick={() => onRetry(item.id)}
                  className="flex items-center justify-center gap-2 rounded-lg bg-accent py-2 font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                >
                  <RotateCcw className="h-4 w-4" strokeWidth={1.5} />
                  Retry
                </button>
              ) : item.status !== "completed" ? (
                <button
                  type="button"
                  onClick={() => onResume(item.id)}
                  className="flex items-center justify-center gap-2 rounded-lg bg-accent py-2 font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                >
                  <Play className="h-4 w-4" strokeWidth={1.5} />
                  Resume
                </button>
              ) : (
                <div className="flex items-center justify-center gap-2 rounded-lg border border-line bg-card py-2 text-accent-ink">
                  <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />
                  Complete
                </div>
              )}

              <button
                type="button"
                onClick={() => onRemove(item.id)}
                className="flex items-center justify-center gap-2 rounded-lg border border-line-strong bg-raised py-2 font-medium text-ink-2 transition-colors hover:border-semantic-danger/40 hover:bg-semantic-danger-muted hover:text-semantic-danger"
              >
                <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                Remove
              </button>
            </div>

            {isDesktop && (
              <button
                type="button"
                onClick={() => onOpenFolder(item.destination)}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-line-strong bg-card py-2 font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
              >
                <FolderOpen className="h-4 w-4" strokeWidth={1.5} />
                Open containing folder
              </button>
            )}

            <div className="space-y-3 rounded-xl border border-line bg-card p-4">
              <div className="text-xs font-medium text-ink">Metadata</div>
              <div className="space-y-2.5">
                <div>
                  <div className="text-ink-3">Source host</div>
                  <div className="mt-0.5 font-mono text-ink-2">{item.host}</div>
                </div>
                <div>
                  <div className="text-ink-3">Saved in</div>
                  <div className="mt-0.5 text-ink-2">
                    {formatShortLocation(item.category, true)}
                  </div>
                </div>
                {uiMode === "power" && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-3">Range support</span>
                    <span className={item.acceptsRanges ? "text-accent-ink" : "text-semantic-warn"}>
                      {item.acceptsRanges ? "Supported" : "Single stream"}
                    </span>
                  </div>
                )}
                {uiMode === "power" && item.etag && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-ink-3">ETag</span>
                    <span className="truncate font-mono text-ink-2">{item.etag}</span>
                  </div>
                )}
                <div className="pt-1">
                  <label htmlFor="detail-category" className="mb-1 block text-ink-3">
                    Category
                  </label>
                  <CustomSelect
                    id="detail-category"
                    compact
                    value={item.category}
                    onChange={(val) => onCategoryChange(item.id, val)}
                    options={Object.entries(CATEGORY_LABELS).map(([k, label]) => ({
                      value: k as DownloadCategory,
                      label,
                    }))}
                  />
                </div>
              </div>
            </div>
          </>
        ) : (
          <div className="space-y-3 rounded-xl border border-line bg-card p-4">
            <div className="text-xs font-medium text-ink">Session summary</div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-line bg-sidebar p-2.5">
                <div className="text-[11px] text-ink-3">Active</div>
                <div className={`mt-0.5 font-mono text-base font-medium tabular-nums ${counts.active > 0 ? "text-accent-ink" : "text-ink"}`}>
                  {counts.active}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-sidebar p-2.5">
                <div className="text-[11px] text-ink-3">Completed</div>
                <div className="mt-0.5 font-mono text-base font-medium tabular-nums text-ink">
                  {counts.completed}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-sidebar p-2.5">
                <div className="text-[11px] text-ink-3">Queued</div>
                <div className="mt-0.5 font-mono text-base font-medium tabular-nums text-ink-2">
                  {counts.queue}
                </div>
              </div>
              <div className="rounded-lg border border-line bg-sidebar p-2.5">
                <div className="text-[11px] text-ink-3">Failed</div>
                <div className="mt-0.5 font-mono text-base font-medium tabular-nums text-semantic-danger">
                  {counts.failed}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-between border-t border-line pt-2.5 font-mono tabular-nums">
              <span className="text-ink-3">Throughput</span>
              <span className="text-accent-ink">{formatSpeed(counts.aggregateSpeed)}</span>
            </div>
          </div>
        )}
      </div>

      {/* Live monitors anchored cleanly at bottom (Prism-style) */}
      <div className="shrink-0 space-y-2 border-t border-line bg-base/40 p-3">
        <CpuMonitorWidget
          samples={cpuSamples}
          currentPercent={cpuPercent}
          coreCount={cpuCoreCount}
          isLive={isDesktop}
        />

        <SpeedMonitorWidget
          samplesKbps={speedSamplesKbps}
          currentKbps={speedCurrentKbps}
          isLive={isDesktop}
          scaleMode={speedScaleMode}
        />
      </div>

      {/* Bottom panel footer */}
      <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-t border-line bg-base/70 px-4 text-[11px]">
        <span className="text-ink-3">Completed files stay safe on disk</span>
        {counts.active > 0 && (
          <button
            type="button"
            onClick={onStopAll}
            className="shrink-0 rounded-md border border-line-strong bg-raised px-2.5 py-1 font-medium text-ink-2 transition-colors hover:text-ink"
          >
            Pause all
          </button>
        )}
        </div>
      </aside>
    </>
  );
};
