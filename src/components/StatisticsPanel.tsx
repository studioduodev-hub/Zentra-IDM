import React, { useState } from "react";
import {
  BarChart3,
  FileText,
  Film,
  Folder,
  Gamepad2,
  Globe,
  Image as ImageIcon,
  Music,
  Package,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { DownloadStatsReport } from "../types/download";
import { CATEGORY_LABELS, formatBytes } from "../utils/format";

interface StatisticsPanelProps {
  stats: DownloadStatsReport | null;
  loading: boolean;
  isDesktop: boolean;
  onRefresh: () => void;
  onRequestReset: () => void;
}

const CAT_ICON: Record<string, LucideIcon> = {
  applications: Package,
  videos: Film,
  pictures: ImageIcon,
  music: Music,
  documents: FileText,
  games: Gamepad2,
  others: Folder,
};

function shortDate(isoDate: string): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const m = months[Number(parts[1]) - 1] || parts[1];
  return `${m} ${Number(parts[2])}`;
}

function niceTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export const StatisticsPanel: React.FC<StatisticsPanelProps> = ({
  stats,
  loading,
  isDesktop,
  onRefresh,
  onRequestReset,
}) => {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!isDesktop) {
    return (
      <div className="max-w-2xl space-y-4">
        <div>
          <h2 className="text-lg font-medium text-ink">Statistics</h2>
          <p className="mt-1 text-xs text-ink-3">
            Run <span className="font-mono font-medium">START-ZENTRA.bat</span> to view your real persistent download history.
          </p>
        </div>
      </div>
    );
  }

  const daily = stats?.daily30 ?? [];
  const maxDayBytes = Math.max(1024 * 1024, ...daily.map((d) => d.bytes));
  const maxSiteBytes = Math.max(1, ...(stats?.topSites.map((s) => s.bytes) ?? [1]));
  const maxCatBytes = Math.max(1, ...(stats?.byCategory.map((c) => c.bytes) ?? [1]));
  const hovered = hoveredIdx !== null ? daily[hoveredIdx] : null;

  const cards = [
    { label: "Today", bytes: stats?.todayBytes ?? 0, files: stats?.todayFiles ?? 0 },
    { label: "Last 7 days", bytes: stats?.weekBytes ?? 0, files: stats?.weekFiles ?? 0 },
    { label: "Last 30 days", bytes: stats?.monthBytes ?? 0, files: stats?.monthFiles ?? 0 },
    { label: "All time", bytes: stats?.allTimeBytes ?? 0, files: stats?.allTimeFiles ?? 0 },
  ];

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-medium text-ink">Statistics</h2>
          <p className="mt-1 text-xs text-ink-3">
            Saved on this computer only — stays visible even after you delete files or clear the list.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="h-8 rounded-lg border border-line-strong bg-card px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink disabled:opacity-50"
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          {(stats?.allTimeFiles ?? 0) > 0 && (
            <button
              type="button"
              onClick={onRequestReset}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-semantic-danger-muted hover:text-semantic-danger"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* 4 Summary cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {cards.map((c) => (
          <div
            key={c.label}
            className="rounded-xl border border-line bg-card p-3.5 transition-colors hover:border-line-strong"
          >
            <div className="text-[11px] font-medium text-ink-3">{c.label}</div>
            <div className="mt-1.5 font-mono text-lg font-semibold tabular-nums text-ink">
              {formatBytes(c.bytes)}
            </div>
            <div className="mt-0.5 text-[11px] text-ink-3">
              {c.files} {c.files === 1 ? "file" : "files"}
            </div>
          </div>
        ))}
      </div>

      {/* Last 30 days bar chart */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium text-ink-2">Last 30 days</span>
          {hovered ? (
            <span className="font-mono text-[11px] tabular-nums text-accent-ink">
              {shortDate(hovered.date)} · {formatBytes(hovered.bytes)} · {hovered.files} {hovered.files === 1 ? "file" : "files"}
            </span>
          ) : (
            <span className="font-mono text-[11px] text-ink-3">
              Peak {formatBytes(maxDayBytes)}
            </span>
          )}
        </div>

        <div className="rounded-xl border border-line bg-card p-4">
          <div className="relative flex h-40 items-end gap-1 border-b border-line pb-1">
            {/* Subtle horizontal reference lines */}
            <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line/80" />
            <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line/80" />

            {daily.map((d, idx) => {
              const pct = d.bytes > 0 ? Math.max(4, Math.round((d.bytes / maxDayBytes) * 100)) : 0;
              return (
                <div
                  key={d.date}
                  onMouseEnter={() => setHoveredIdx(idx)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  className="group relative flex h-full flex-1 items-end"
                >
                  <div
                    className={`w-full rounded-t-sm transition-all duration-300 ${
                      d.bytes > 0
                        ? hoveredIdx === idx
                          ? "bg-accent-hover"
                          : "bg-accent"
                        : "bg-transparent group-hover:bg-raised"
                    }`}
                    style={{ height: d.bytes > 0 ? `${pct}%` : "4px" }}
                  />
                </div>
              );
            })}
          </div>
          <div className="mt-2 flex items-center justify-between font-mono text-[10px] text-ink-3">
            <span>{daily[0] ? shortDate(daily[0].date) : ""}</span>
            <span>{daily[14] ? shortDate(daily[14].date) : ""}</span>
            <span>Today</span>
          </div>
        </div>
      </div>

      {/* Top sites + By category */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <div className="text-xs font-medium text-ink-2">Top sites</div>
          <div className="divide-y divide-line rounded-xl border border-line bg-card">
            {(stats?.topSites.length ?? 0) === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-ink-3">
                No completed downloads recorded yet.
              </div>
            ) : (
              stats!.topSites.map((site) => {
                const widthPct = Math.max(3, Math.round((site.bytes / maxSiteBytes) * 100));
                return (
                  <div key={site.host} className="space-y-1.5 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2 text-ink">
                        <Globe className="h-3.5 w-3.5 shrink-0 text-ink-3" strokeWidth={1.6} />
                        <span className="truncate font-medium">{site.host}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                        {formatBytes(site.bytes)} · {site.files}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-300"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-ink-2">By category</div>
          <div className="divide-y divide-line rounded-xl border border-line bg-card">
            {(stats?.byCategory.length ?? 0) === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-ink-3">
                Categories appear here after your first download completes.
              </div>
            ) : (
              stats!.byCategory.map((row) => {
                const Icon = CAT_ICON[row.category] ?? Folder;
                const label =
                  CATEGORY_LABELS[row.category as keyof typeof CATEGORY_LABELS] ?? row.category;
                const widthPct = Math.max(3, Math.round((row.bytes / maxCatBytes) * 100));
                return (
                  <div key={row.category} className="space-y-1.5 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2 text-ink">
                        <Icon className="h-3.5 w-3.5 shrink-0 text-ink-3" strokeWidth={1.6} />
                        <span className="truncate font-medium">{label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-3">
                        {formatBytes(row.bytes)} · {row.files}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
                      <div
                        className="h-full rounded-full bg-accent transition-[width] duration-300"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Persistent completed log (visible even after files are deleted!) */}
      {(stats?.recentHistory.length ?? 0) > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-medium text-ink-2">
            <BarChart3 className="h-3.5 w-3.5 text-accent" strokeWidth={1.6} />
            <span>Download history log (kept even if files are deleted)</span>
          </div>
          <div className="max-h-60 divide-y divide-line overflow-y-auto rounded-xl border border-line bg-card">
            {stats!.recentHistory.map((entry) => {
              const Icon = CAT_ICON[entry.category] ?? Folder;
              return (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <Icon className="h-3.5 w-3.5 shrink-0 text-ink-3" strokeWidth={1.6} />
                    <div className="min-w-0">
                      <div className="truncate font-medium text-ink" title={entry.filename}>
                        {entry.filename}
                      </div>
                      <div className="truncate text-[10px] text-ink-3">
                        {CATEGORY_LABELS[entry.category] ?? entry.category} · {entry.host}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right font-mono text-[11px] tabular-nums text-ink-2">
                    <div>{formatBytes(entry.bytes)}</div>
                    <div className="text-[10px] text-ink-3">{niceTime(entry.completedAt)}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
