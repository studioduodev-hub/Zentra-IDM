import React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Pause,
  Play,
  X,
  type LucideIcon,
} from "lucide-react";
import type {
  NotificationKind,
  NotificationPosition,
  ToastNotification,
} from "../types/download";

interface NotificationCenterProps {
  items: ToastNotification[];
  position: NotificationPosition;
  onDismiss: (id: string) => void;
}

const KIND_META: Record<
  NotificationKind,
  { icon: LucideIcon; iconColor: string; ring: string }
> = {
  started: {
    icon: Play,
    iconColor: "text-accent-ink",
    ring: "border-accent-line bg-accent-muted",
  },
  completed: {
    icon: CheckCircle2,
    iconColor: "text-accent-ink",
    ring: "border-accent-line bg-accent-muted",
  },
  paused: {
    icon: Pause,
    iconColor: "text-semantic-warn",
    ring: "border-semantic-warn/30 bg-semantic-warn-muted",
  },
  failed: {
    icon: AlertTriangle,
    iconColor: "text-semantic-danger",
    ring: "border-semantic-danger/30 bg-semantic-danger-muted",
  },
  info: {
    icon: Info,
    iconColor: "text-ink-2",
    ring: "border-line-strong bg-raised",
  },
};

export const NotificationCenter: React.FC<NotificationCenterProps> = ({
  items,
  position,
  onDismiss,
}) => {
  if (items.length === 0) return null;

  const posClass =
    position === "top-right" ? "top-5 right-5" : "bottom-5 right-5";

  return (
    <div
      aria-live="polite"
      className={`pointer-events-none fixed z-[60] flex w-80 max-w-[90vw] flex-col gap-2 ${posClass}`}
    >
      {items.map((n) => {
        const meta = KIND_META[n.kind];
        const Icon = meta.icon;
        return (
          <div
            key={n.id}
            role="status"
            className="anim-toast pointer-events-auto flex items-start gap-3 rounded-xl border border-line-strong bg-card p-3 shadow-menu"
          >
            <div
              className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${meta.ring}`}
            >
              <Icon className={`h-3.5 w-3.5 ${meta.iconColor}`} strokeWidth={1.75} />
            </div>

            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium text-ink">{n.title}</div>
              {n.message && (
                <div className="mt-0.5 truncate text-[11px] text-ink-3" title={n.message}>
                  {n.message}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onDismiss(n.id)}
              aria-label="Dismiss notification"
              className="rounded-md p-1 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.5} />
            </button>
          </div>
        );
      })}
    </div>
  );
};
