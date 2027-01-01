import React, { useEffect } from "react";
import { Lock, X } from "lucide-react";
import type { DownloadItem } from "../types/download";

interface SiteBlockedModalProps {
  item: DownloadItem | null;
  onClose: () => void;
  onRemove: (id: string) => void;
}

/**
 * Calm, centered notice when a website blocks downloading (sign-in verification,
 * private video, region block, or missing permission). Avoids alarming red
 * "MEDIA_FAILED" boxes so users understand immediately that the site restricted
 * the file — not that Zentra is broken.
 */
export const SiteBlockedModal: React.FC<SiteBlockedModalProps> = ({
  item,
  onClose,
  onRemove,
}) => {
  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, onClose]);

  if (!item) return null;

  const isMissingTool = item.errorCode === "MEDIA_MISSING";
  const isFolderPerm = item.errorCode === "PERMISSION_DENIED";
  const heading = isMissingTool
    ? "yt-dlp required"
    : isFolderPerm
      ? "Folder permission denied"
      : "Download not allowed";
  const reason =
    item.errorMessage?.replace(/^Can't download[^—–-]*[—–-]\s*/i, "").trim() ||
    "This site requires sign-in or doesn't allow direct downloads.";
  const displayReason = reason.charAt(0).toUpperCase() + reason.slice(1);
  const bodyCopy = isMissingTool
    ? `${displayReason} Run: winget install yt-dlp.yt-dlp (Windows), brew install yt-dlp (macOS), or sudo apt install yt-dlp (Ubuntu).`
    : isFolderPerm
      ? displayReason
      : `${displayReason} Zentra can't download protected files without the site's permission.`;

  return (
    <div
      className="anim-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="site-blocked-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal w-full max-w-md overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line-strong bg-base text-ink-2">
              <Lock className="h-[18px] w-[18px]" strokeWidth={1.7} />
            </div>
            <div className="min-w-0">
              <h2
                id="site-blocked-title"
                className="text-[15px] font-medium leading-snug text-ink"
              >
                {heading}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-ink-2">
                {bodyCopy}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notice"
            className="rounded-lg p-1 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="mx-5 mt-4 rounded-xl border border-line bg-base px-3.5 py-2.5">
          <div className="truncate text-xs font-medium text-ink" title={item.safeFilename}>
            {item.safeFilename}
          </div>
          <div className="mt-0.5 truncate font-mono text-[11px] text-ink-3">
            {item.host}
          </div>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-line bg-sidebar px-5 py-3.5">
          <button
            type="button"
            onClick={() => {
              onRemove(item.id);
              onClose();
            }}
            className="zf-press h-9 rounded-lg border border-line-strong bg-card px-4 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
          >
            Remove entry
          </button>
          <button
            type="button"
            onClick={onClose}
            className="zf-press h-9 rounded-lg bg-accent px-4 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
};
