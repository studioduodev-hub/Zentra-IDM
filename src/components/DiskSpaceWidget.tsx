import React from "react";
import { HardDrive } from "lucide-react";
import type { DiskSpaceInfo } from "../types/download";
import { formatBytes } from "../utils/format";

interface DiskSpaceWidgetProps {
  disk: DiskSpaceInfo;
  isLive: boolean;
}

export const DiskSpaceWidget: React.FC<DiskSpaceWidgetProps> = ({ disk, isLive }) => {
  const radius = 48;
  const circumference = Math.PI * radius;
  const strokeDashoffset = circumference - (circumference * disk.usedPercent) / 100;

  const gaugeColor =
    disk.usedPercent >= 90
      ? "rgb(var(--zf-danger-rgb))"
      : disk.usedPercent >= 75
        ? "rgb(var(--zf-warn-rgb))"
        : "rgb(var(--zf-accent-rgb))";

  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-medium text-ink">
          <HardDrive className="h-4 w-4 text-ink-3" strokeWidth={1.5} />
          <span>Disk space</span>
        </div>
        <span className="font-mono text-[11px] text-ink-3">
          {isLive ? "Live" : "Offline"}
        </span>
      </div>

      <div className="relative mx-auto flex h-[72px] w-[124px] items-end justify-center">
        <svg viewBox="0 0 120 68" className="h-full w-full overflow-visible">
          <path
            d="M 12 60 A 48 48 0 0 1 108 60"
            fill="none"
            stroke="rgb(var(--zf-raised-rgb))"
            strokeWidth="8"
            strokeLinecap="round"
          />
          <path
            d="M 12 60 A 48 48 0 0 1 108 60"
            fill="none"
            stroke={gaugeColor}
            strokeWidth="8"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className="transition-[stroke-dashoffset] duration-300"
          />
        </svg>
        <div className="absolute bottom-0 text-center">
          <div className="font-mono text-xl font-medium tabular-nums leading-none text-ink">
            {disk.usedPercent}%
          </div>
          <div className="mt-1 text-[11px] text-ink-3">used</div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between gap-2 text-xs">
        <span className="truncate font-mono text-ink-2" title={disk.mountPoint}>
          {disk.mountPoint}
        </span>
        <span className="shrink-0 font-mono tabular-nums text-accent-ink">
          {formatBytes(disk.availableBytes)} free
        </span>
      </div>
    </div>
  );
};
