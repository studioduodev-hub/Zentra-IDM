import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FolderOpen,
  Gauge,
  Info,
  Pause,
  Play,
  RotateCcw,
  Tag,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { DownloadCategory, DownloadItem } from "../types/download";
import { CATEGORY_LABELS } from "../utils/format";

interface FileContextMenuProps {
  item: DownloadItem | null;
  x: number;
  y: number;
  onClose: () => void;
  onOpenFile: (item: DownloadItem) => void;
  onShowInFolder: (item: DownloadItem) => void;
  onResume: (id: string) => void;
  onPause: (id: string) => void;
  onDownloadAgain: (id: string) => void;
  onOpenSpeedLimit: () => void;
  onMoveCategory: (id: string, category: DownloadCategory) => void;
  onMoveQueue: (id: string, direction: "up" | "down") => void;
  onCopyLink: (url: string) => void;
  onShowDetails: (id: string) => void;
  onShowProperties: (id: string) => void;
  onDelete: (id: string) => void;
  onDeleteWithFiles: (id: string) => void;
}

const CATEGORIES: DownloadCategory[] = [
  "applications",
  "videos",
  "pictures",
  "music",
  "documents",
  "games",
  "others",
];

/**
 * IDM-style context menu opened by double-clicking OR right-clicking any download row.
 * Styled to match Zentra's crisp Light Mode floating card design (no "Prism Send").
 */
export const FileContextMenu: React.FC<FileContextMenuProps> = ({
  item,
  x,
  y,
  onClose,
  onOpenFile,
  onShowInFolder,
  onResume,
  onPause,
  onDownloadAgain,
  onOpenSpeedLimit,
  onMoveCategory,
  onMoveQueue,
  onCopyLink,
  onShowDetails,
  onShowProperties,
  onDelete,
  onDeleteWithFiles,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [catOpen, setCatOpen] = useState(false);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const maxX = window.innerWidth - rect.width - 12;
    const maxY = window.innerHeight - rect.height - 12;
    setPos({
      left: Math.max(12, Math.min(x, maxX)),
      top: Math.max(12, Math.min(y, maxY)),
    });
  }, [x, y, item]);

  useEffect(() => {
    setCatOpen(false);
  }, [item, x, y]);

  useEffect(() => {
    if (!item) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [item, onClose]);

  if (!item) return null;

  const isCompleted = item.status === "completed";
  const isDownloading = item.status === "downloading";
  // Auto-flip category submenu to the LEFT (and upward near bottom) so it never clips off-screen
  const flipSubmenuLeft = pos.left + 224 + 172 > window.innerWidth;
  const flipSubmenuUp = pos.top + 280 > window.innerHeight;

  const Row = ({
    label,
    icon: Icon,
    shortcut,
    disabled,
    danger,
    onClick,
  }: {
    label: string;
    icon: LucideIcon;
    shortcut?: string;
    disabled?: boolean;
    danger?: boolean;
    onClick: () => void;
  }) => (
    <button
      type="button"
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        setCatOpen(false);
        onClick();
        onClose();
      }}
      className={`flex w-full items-center justify-between gap-4 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        danger
          ? "text-semantic-danger hover:bg-semantic-danger-muted"
          : "text-ink hover:bg-raised"
      }`}
    >
      <span className="flex items-center gap-2.5">
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${danger ? "text-semantic-danger" : "text-ink-3"}`}
          strokeWidth={1.6}
        />
        <span className="font-medium">{label}</span>
      </span>
      {shortcut && (
        <span className="font-mono text-[10.5px] text-ink-3">{shortcut}</span>
      )}
    </button>
  );

  return (
    <div
      ref={menuRef}
      role="menu"
      style={{ left: pos.left, top: pos.top }}
      className="anim-dropdown-left fixed z-[80] w-56 rounded-xl border border-line-strong bg-card p-1.5 shadow-modal"
    >
      <Row
        label="Open"
        icon={ExternalLink}
        shortcut="Enter"
        disabled={!isCompleted}
        onClick={() => onOpenFile(item)}
      />
      <Row
        label="Show in folder"
        icon={FolderOpen}
        onClick={() => onShowInFolder(item)}
      />

      <div className="my-1 border-t border-line" />

      <Row
        label="Resume"
        icon={Play}
        disabled={isCompleted || isDownloading}
        onClick={() => onResume(item.id)}
      />
      <Row
        label="Pause"
        icon={Pause}
        shortcut="Space"
        disabled={!isDownloading}
        onClick={() => onPause(item.id)}
      />
      <Row
        label="Download again"
        icon={RotateCcw}
        onClick={() => onDownloadAgain(item.id)}
      />
      <Row
        label="Speed limit..."
        icon={Gauge}
        onClick={onOpenSpeedLimit}
      />

      <div className="my-1 border-t border-line" />

      {/* Category submenu */}
      <div
        className="relative"
        onMouseEnter={() => setCatOpen(true)}
        onMouseLeave={() => setCatOpen(false)}
      >
        <button
          type="button"
          onClick={() => setCatOpen((o) => !o)}
          className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium text-ink transition-colors hover:bg-raised"
        >
          <span className="flex items-center gap-2.5">
            {flipSubmenuLeft ? (
              <ChevronLeft className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
            ) : (
              <Tag className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
            )}
            <span>Move to category</span>
          </span>
          {flipSubmenuLeft ? (
            <Tag className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.5} />
          )}
        </button>

        {catOpen && (
          <div
            className={`anim-dropdown-left absolute z-[85] w-44 rounded-xl border border-line-strong bg-card p-1 shadow-modal ${
              flipSubmenuLeft ? "right-[calc(100%+6px)]" : "left-[calc(100%+6px)]"
            } ${flipSubmenuUp ? "bottom-0" : "top-0"}`}
          >
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCatOpen(false);
                  onMoveCategory(item.id, cat);
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                  item.category === cat
                    ? "bg-accent-muted font-medium text-accent-ink"
                    : "text-ink-2 hover:bg-raised hover:text-ink"
                }`}
              >
                <span>{CATEGORY_LABELS[cat]}</span>
                {item.category === cat && (
                  <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      <Row
        label="Move up in queue"
        icon={ArrowUp}
        onClick={() => onMoveQueue(item.id, "up")}
      />
      <Row
        label="Move down in queue"
        icon={ArrowDown}
        onClick={() => onMoveQueue(item.id, "down")}
      />

      <div className="my-1 border-t border-line" />

      <Row
        label="Copy link"
        icon={Copy}
        shortcut="Ctrl+C"
        onClick={() => onCopyLink(item.url)}
      />
      <Row
        label="Details"
        icon={Activity}
        onClick={() => onShowDetails(item.id)}
      />
      <Row
        label="Properties..."
        icon={Info}
        shortcut="F2"
        onClick={() => onShowProperties(item.id)}
      />

      <div className="my-1 border-t border-line" />

      <Row
        label="Delete"
        icon={Trash2}
        shortcut="Del"
        danger
        onClick={() => onDelete(item.id)}
      />
      <Row
        label="Delete with files..."
        icon={Trash2}
        danger
        onClick={() => onDeleteWithFiles(item.id)}
      />
    </div>
  );
};
