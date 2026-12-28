import React from "react";
import { Cpu } from "lucide-react";

interface CpuArcWidgetProps {
  cpuPercent: number;
  coreCount?: number;
  isLive: boolean;
}

/**
 * Compact CPU Runtime Health arc gauge anchored at the bottom of the left sidebar.
 * Pure Light Mode + single accent (no gradients, no fake cleaner buttons, no paths).
 */
export const CpuArcWidget: React.FC<CpuArcWidgetProps> = ({
  cpuPercent,
  coreCount,
  isLive,
}) => {
  const clamped = Math.max(0, Math.min(100, Math.round(cpuPercent)));
  const r = 42;
  const halfCirc = Math.PI * r;
  const offset = halfCirc - (halfCirc * clamped) / 100;

  const statusMeta = !isLive
    ? {
        label: "Engine offline",
        tip: "Launch Zentra to monitor live CPU",
        stroke: "rgb(var(--zf-ink-3-rgb))",
        tone: "text-ink-3",
        pill: "border-line bg-raised text-ink-3",
      }
    : clamped >= 85
      ? {
          label: "High load",
          tip: "Lower parallel connections if laggy",
          stroke: "rgb(var(--zf-danger-rgb))",
          tone: "text-semantic-danger",
          pill: "border-semantic-danger/25 bg-semantic-danger-muted text-semantic-danger",
        }
      : clamped >= 65
        ? {
            label: "Moderate load",
            tip: "Downloads running balanced",
            stroke: "rgb(var(--zf-warn-rgb))",
            tone: "text-semantic-warn",
            pill: "border-semantic-warn/25 bg-semantic-warn-muted text-semantic-warn",
          }
        : {
            label: "Smooth",
            tip: "Full download speed ready",
            stroke: "rgb(var(--zf-accent-rgb))",
            tone: "text-accent-ink",
            pill: "border-accent-line bg-accent-muted text-accent-ink",
          };

  return (
    <div className="rounded-xl border border-line bg-card p-3">
      <div className="mb-1 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-medium text-ink">
          <Cpu className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
          CPU runtime
        </span>
        <span className="font-mono text-[10px] tabular-nums text-ink-3">
          {coreCount ? `${coreCount}c` : isLive ? "Live" : "Off"}
        </span>
      </div>

      <div className="relative mx-auto flex h-[56px] w-[108px] items-end justify-center">
        <svg viewBox="0 0 108 58" className="h-full w-full overflow-visible">
          <path
            d="M 12 52 A 42 42 0 0 1 96 52"
            fill="none"
            stroke="rgb(var(--zf-raised-rgb))"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            d="M 12 52 A 42 42 0 0 1 96 52"
            fill="none"
            stroke={statusMeta.stroke}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={halfCirc}
            strokeDashoffset={offset}
            style={{
              transition:
                "stroke-dashoffset 410ms cubic-bezier(0.24, 1, 0.4, 1), stroke 300ms ease",
            }}
          />
        </svg>
        <div className="absolute bottom-0 text-center">
          <div className="font-mono text-lg font-medium tabular-nums leading-none text-ink">
            {isLive ? `${clamped}%` : "—"}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-col items-center gap-1 text-center">
        <span
          className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${statusMeta.pill}`}
        >
          {statusMeta.label}
        </span>
        <span className="text-[10.5px] leading-tight text-ink-3">
          {statusMeta.tip}
        </span>
      </div>
    </div>
  );
};
