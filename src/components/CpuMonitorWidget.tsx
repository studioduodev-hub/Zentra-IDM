import React, { useMemo } from "react";
import { Cpu } from "lucide-react";

interface CpuMonitorWidgetProps {
  /** History of CPU usage samples (0–100%). */
  samples: number[];
  /** Current CPU usage (0–100%). */
  currentPercent: number;
  /** Logical core count when known. */
  coreCount?: number;
  /** True when fed by Rust `sysinfo`; false in browser preview mode. */
  isLive: boolean;
}

/** Builds a smooth Catmull-Rom → cubic Bezier SVG path so rises & drops glide cleanly. */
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

export const CpuMonitorWidget: React.FC<CpuMonitorWidgetProps> = ({
  samples,
  currentPercent,
  coreCount,
  isLive,
}) => {
  const clamped = Math.max(0, Math.min(100, currentPercent));
  const peak = useMemo(
    () => samples.reduce((m, v) => Math.max(m, v), clamped),
    [samples, clamped]
  );

  const width = 200;
  const height = 62;
  const padY = 5;
  const plotH = height - padY * 2;

  const { linePath, areaPath, lastX, lastY } = useMemo(() => {
    const pts = samples.length >= 2 ? samples : [0, clamped];
    const step = width / Math.max(1, pts.length - 1);
    const coords = pts.map((v, i) => {
      const ratio = Math.max(0, Math.min(1, v / 100));
      return {
        x: Number((i * step).toFixed(1)),
        y: Number((padY + plotH - ratio * plotH).toFixed(1)),
      };
    });
    const line = buildSmoothPath(coords);
    const last = coords[coords.length - 1];
    const area = `${line} L ${last.x} ${height} L 0 ${height} Z`;
    return { linePath: line, areaPath: area, lastX: last.x, lastY: last.y };
  }, [samples, clamped, plotH]);

  const strokeColor =
    clamped >= 85
      ? "rgb(var(--zf-danger-rgb))"
      : clamped >= 65
        ? "rgb(var(--zf-warn-rgb))"
        : "rgb(var(--zf-accent-rgb))";

  const fillColor =
    clamped >= 85
      ? "var(--zf-danger-muted)"
      : clamped >= 65
        ? "var(--zf-warn-muted)"
        : "var(--zf-accent-muted)";

  const valueTone =
    clamped >= 85
      ? "text-semantic-danger"
      : clamped >= 65
        ? "text-semantic-warn"
        : "text-accent-ink";

  return (
    <div className="rounded-xl border border-line bg-card p-3.5 transition-colors duration-200">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-ink">
          <Cpu className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
          <span>CPU usage</span>
        </div>
        <span className="rounded-md border border-line bg-raised px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
          {isLive ? "Live" : "Offline"}
        </span>
      </div>

      <div className="mb-2 flex items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-0.5 font-mono tabular-nums">
          <span className="text-lg font-medium leading-none text-ink">
            {Math.round(clamped)}
          </span>
          <span className={`text-[11px] font-medium ${valueTone}`}>%</span>
        </div>
        <span className="font-mono text-[10px] tabular-nums text-ink-3">
          {coreCount ? `${coreCount} cores · ` : ""}Peak {Math.round(peak)}%
        </span>
      </div>

      <div className="flex items-stretch gap-1.5">
        <div className="flex w-6 shrink-0 flex-col justify-between py-0.5 text-right font-mono text-[9px] tabular-nums leading-none text-ink-3">
          <span>100</span>
          <span>50</span>
          <span>0</span>
        </div>

        <div className="relative min-w-0 flex-1 overflow-hidden rounded-lg border border-line bg-[color:var(--zf-graph-bg)]">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="none"
            className="block h-[62px] w-full"
            aria-label={`CPU usage graph at ${Math.round(clamped)} percent`}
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
            <path d={areaPath} fill={fillColor} />
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth={1.85}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx={lastX} cy={lastY} r={2.6} fill={strokeColor} />
          </svg>
        </div>
      </div>

      {/* Smooth rising/falling 0–100 level bar */}
      <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-raised">
        <div
          className={`h-full rounded-full transition-[width,background-color] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            clamped >= 85
              ? "bg-semantic-danger"
              : clamped >= 65
                ? "bg-semantic-warn"
                : "bg-accent"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
};
