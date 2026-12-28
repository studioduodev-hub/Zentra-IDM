import React from "react";
import { ArrowDown, ArrowUp, Pause, Play } from "lucide-react";
import { CustomSelect } from "./Dropdown";
import type { AppSettings, DownloadItem, QueuePriority } from "../types/download";
import { formatBytes } from "../utils/format";

interface QueueViewProps {
  items: DownloadItem[];
  searchQuery: string;
  settings: AppSettings;
  onMove: (id: string, direction: "up" | "down") => void;
  onPriorityChange: (id: string, priority: QueuePriority) => void;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onResume: (id: string) => void;
  onPause: (id: string) => void;
}

export const QueueView: React.FC<QueueViewProps> = ({
  items,
  searchQuery,
  settings,
  onMove,
  onPriorityChange,
  onUpdateSettings,
  onResume,
  onPause,
}) => {
  const q = searchQuery.trim().toLowerCase();
  const queuedItems = items
    .filter(
      (i) =>
        (i.status === "queued" ||
          i.status === "scheduled" ||
          i.status === "downloading" ||
          i.status === "failed") &&
        (!q ||
          i.safeFilename.toLowerCase().includes(q) ||
          i.host.toLowerCase().includes(q) ||
          i.status.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q))
    )
    .sort((a, b) => (a.queuePosition ?? 999) - (b.queuePosition ?? 999));

  return (
    <div className="anim-view flex-1 overflow-y-auto p-6">
      <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-line bg-card p-5">
          <div className="text-xs text-ink-3">Simultaneous downloads</div>
          <div className="mt-2 flex items-center justify-between gap-4">
            <input
              type="range"
              min={1}
              max={8}
              value={settings.maxConcurrentDownloads}
              onChange={(e) =>
                onUpdateSettings({ maxConcurrentDownloads: Number(e.target.value) })
              }
              className="flex-1 accent-accent"
            />
            <span className="w-6 text-right font-mono text-2xl font-medium tabular-nums text-ink">
              {settings.maxConcurrentDownloads}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-card p-5">
          <div className="text-xs text-ink-3">Connections per file</div>
          <div className="mt-2 flex items-center justify-between gap-4">
            <input
              type="range"
              min={1}
              max={8}
              value={settings.connectionsPerDownload}
              onChange={(e) =>
                onUpdateSettings({ connectionsPerDownload: Number(e.target.value) })
              }
              className="flex-1 accent-accent"
            />
            <span className="w-6 text-right font-mono text-2xl font-medium tabular-nums text-ink">
              {settings.connectionsPerDownload}
            </span>
          </div>
        </div>

        <div className="rounded-xl border border-line bg-card p-5">
          <div className="text-xs text-ink-3">Scheduled tasks</div>
          <div className="mt-2 font-mono text-2xl font-medium tabular-nums text-ink">
            {items.filter((i) => i.status === "scheduled").length}
          </div>
          <div className="mt-1 text-xs text-ink-3">Preserved across restarts</div>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-card">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-sm font-medium text-ink">Queue order</h2>
          <span className="font-mono text-xs tabular-nums text-ink-3">
            {queuedItems.length} items
          </span>
        </div>

        {queuedItems.length === 0 ? (
          <div className="p-10 text-center text-sm text-ink-3">
            No queued or scheduled downloads
          </div>
        ) : (
          <div className="divide-y divide-line">
            {queuedItems.map((item, idx) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center gap-4 px-5 py-3 transition-colors hover:bg-raised/60"
              >
                <span className="w-6 font-mono text-xs tabular-nums text-ink-3">
                  {idx + 1}
                </span>
                <div className="min-w-[200px] flex-1">
                  <div className="truncate text-sm font-medium text-ink">
                    {item.safeFilename}
                  </div>
                  <div className="text-xs text-ink-3">
                    {item.host} · {formatBytes(item.totalBytes)}
                    {item.scheduledAt ? ` · ${item.scheduledAt}` : ""}
                  </div>
                </div>

                <div className="w-28 shrink-0">
                  <CustomSelect
                    compact
                    ariaLabel={`Priority for ${item.safeFilename}`}
                    value={item.priority}
                    onChange={(val) => onPriorityChange(item.id, val)}
                    options={[
                      { value: "high", label: "High" },
                      { value: "normal", label: "Normal" },
                      { value: "low", label: "Low" },
                    ]}
                  />
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => onMove(item.id, "up")}
                    disabled={idx === 0}
                    aria-label="Move up"
                    className="rounded-lg border border-line bg-sidebar p-1.5 text-ink-2 transition-colors hover:bg-raised hover:text-ink disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                  <button
                    type="button"
                    onClick={() => onMove(item.id, "down")}
                    disabled={idx === queuedItems.length - 1}
                    aria-label="Move down"
                    className="rounded-lg border border-line bg-sidebar p-1.5 text-ink-2 transition-colors hover:bg-raised hover:text-ink disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" strokeWidth={1.5} />
                  </button>
                  {item.status === "downloading" ? (
                    <button
                      type="button"
                      onClick={() => onPause(item.id)}
                      aria-label="Pause"
                      className="ml-1 rounded-lg border border-line bg-sidebar p-1.5 text-ink-2 transition-colors hover:bg-raised hover:text-ink"
                    >
                      <Pause className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onResume(item.id)}
                      aria-label="Start or resume"
                      className="ml-1 rounded-lg border border-accent-line bg-accent-muted p-1.5 text-accent-ink transition-colors hover:bg-accent/20"
                    >
                      <Play className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
