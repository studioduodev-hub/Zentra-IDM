import React, { useMemo } from "react";
import { Activity } from "lucide-react";
import type { SpeedScaleMode } from "../types/download";

interface SpeedMonitorWidgetProps {
  /** History of throughput samples in KB/s (oldest → newest). */
  samplesKbps: number[];
  /** Current live speed in KB/s. */
  currentKbps: number;
  /** True when fed by the Rust desktop engine; false in browser preview mode. */
  isLive: boolean;
  scaleMode: SpeedScaleMode;
}

function buildSmoothPath(coords: Array<{ x: number; y: number }>): string {
  if (coords.length === 0) return "";
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`;
  let d = `M ${coords[0].x} ${coords[0].y}`;
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[Math.max(0, i - 1)];
    const p1 = coords[i];
    const p2 = coords[i + 1];
    const p3 = coords[Math.min(coords.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = p1.y + (p2.y - p0.y) / 6;
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = p2.y - (p3.y - p1.y) / 6;
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  return d;
}

export const SpeedMonitorWidget: React.FC<SpeedMonitorWidgetProps> = ({
  samplesKbps,
  currentKbps,
  isLive,
  scaleMode,
}) => {
  const peakKbps = useMemo(
    () => samplesKbps.reduce((max, v) => Math.max(max, v), currentKbps),
    [samplesKbps, currentKbps]
  );

  const { maxVal, displayUnit, factor, midLabel, topLabel } = useMemo(() => {
    if (scaleMode === "100-kbps") {
      return { maxVal: 100, displayUnit: "KB/s", factor: 1, midLabel: "50", topLabel: "100" };
    }
    if (scaleMode === "1000-kbps") {
      return { maxVal: 1000, displayUnit: "KB/s", factor: 1, midLabel: "500", topLabel: "1000" };
    }
    if (scaleMode === "100-mbps") {
      return { maxVal: 100, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "50", topLabel: "100" };
    }
    // Smart Task-Manager-style auto ceiling so every real speed fills the graph cleanly
    const peakMb = peakKbps / 1024;
    if (peakKbps <= 100) {
      return { maxVal: 100, displayUnit: "KB/s", factor: 1, midLabel: "50", topLabel: "100" };
    }
    if (peakKbps <= 500) {
      return { maxVal: 500, displayUnit: "KB/s", factor: 1, midLabel: "250", topLabel: "500" };
    }
    if (peakMb <= 1) {
      return { maxVal: 1, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "0.5", topLabel: "1" };
    }
    if (peakMb <= 2) {
      return { maxVal: 2, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "1", topLabel: "2" };
    }
    if (peakMb <= 5) {
      return { maxVal: 5, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "2.5", topLabel: "5" };
    }
    if (peakMb <= 10) {
      return { maxVal: 10, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "5", topLabel: "10" };
    }
    if (peakMb <= 25) {
      return { maxVal: 25, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "12.5", topLabel: "25" };
    }
    if (peakMb <= 50) {
      return { maxVal: 50, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "25", topLabel: "50" };
    }
    return { maxVal: 100, displayUnit: "MB/s", factor: 1 / 1024, midLabel: "50", topLabel: "100" };
  }, [scaleMode, peakKbps]);

  const width = 200;
  const height = 62;
  const padY = 5;
  const plotH = height - padY * 2;

  const { linePath, areaPath, lastX, lastY } = useMemo(() => {
    const pts = samplesKbps.length >= 2 ? samplesKbps : [0, currentKbps];
    const step = width / Math.max(1, pts.length - 1);
    const coords = pts.map((rawKbps, idx) => {
      const ratio = Math.max(0, Math.min(1, (rawKbps * factor) / maxVal));
      return {
        x: Number((idx * step).toFixed(1)),
        y: Number((padY + plotH - ratio * plotH).toFixed(1)),
      };
    });
    const line = buildSmoothPath(coords);
    const last = coords[coords.length - 1];
    const area = `${line} L ${last.x} ${height} L 0 ${height} Z`;
    return { linePath: line, areaPath: area, lastX: last.x, lastY: last.y };
  }, [samplesKbps, currentKbps, factor, maxVal, plotH]);

  const formattedCurrent =
    displayUnit === "MB/s"
      ? (currentKbps / 1024).toFixed(2)
      : Math.round(currentKbps).toString();

  const scalePercent = Math.max(
    0,
    Math.min(100, Math.round(((currentKbps * factor) / maxVal) * 100))
  );

  const formattedPeak =
    displayUnit === "MB/s"
      ? `${(peakKbps / 1024).toFixed(1)} MB/s`
      : `${Math.round(peakKbps)} KB/s`;

  return (
    <div className="rounded-xl border border-line bg-card p-3.5 transition-colors duration-200">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-ink">
          <Activity className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
          <span>Internet speed</span>
        </div>
        <span className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
          {isLive ? "Live" : "Offline"}
        </span>
      </div>

      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-1 font-mono tabular-nums">
          <span className="text-lg font-medium leading-none text-ink">
            {formattedCurrent}
          </span>
          <span className="text-[11px] font-medium text-accent-ink">{displayUnit}</span>
        </div>
        <span className="font-mono text-[10px] tabular-nums text-ink-3">
          Peak {formattedPeak}
        </span>
      </div>

      <div className="flex items-stretch gap-1.5">
        <div className="flex w-6 shrink-0 flex-col justify-between py-0.5 text-right font-mono text-[9px] tabular-nums leading-none text-ink-3">
          <span>{topLabel}</span>
          <span>{midLabel}</span>
          <span>0</span>
        </div>

        <div className="relative min-w-0 flex-1 overflow-hidden rounded-lg border border-line bg-[color:var(--zf-graph-bg)]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="block h-[62px] w-full"
            aria-label={`Internet speed graph at ${formattedCurrent} ${displayUnit}`}
          >
            <line
              x1={0}
              y1={padY}
              x2={width}
              y2={padY}
              stroke="var(--zf-graph-grid)"
              strokeWidth={1}
            />
            <line
              x1={0}
              y1={padY + plotH / 2}
              x2={width}
              y2={padY + plotH / 2}
              stroke="var(--zf-graph-grid)"
              strokeDasharray="3 3"
              strokeWidth={1}
            />
            <line
              x1={0}
              y1={height - padY}
              x2={width}
              y2={height - padY}
              stroke="var(--zf-graph-grid)"
              strokeWidth={1}
            />
            <path d={areaPath} fill="var(--zf-accent-muted)" />
            <path
              d={linePath}
              fill="none"
              stroke="rgb(var(--zf-accent-rgb))"
              strokeWidth={1.85}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={lastX} cy={lastY} r={2.6} fill="rgb(var(--zf-accent-rgb))" />
          </svg>
        </div>
      </div>

      {/* Smooth rising/falling 0–100 level bar */}
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-raised">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: `${scalePercent}%` }}
        />
      </div>
    </div>
  );
};
