import React, { useEffect, useRef, useState } from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

export interface ConfirmActionState {
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: "danger" | "warning" | "neutral";
  items?: string[];
  checkboxLabel?: string;
  defaultChecked?: boolean;
  onConfirm: (checked?: boolean) => void | Promise<void>;
}

interface ConfirmActionModalProps {
  state: ConfirmActionState | null;
  onClose: () => void;
}

export const ConfirmActionModal: React.FC<ConfirmActionModalProps> = ({
  state,
  onClose,
}) => {
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    if (!state) return;
    setChecked(Boolean(state.defaultChecked));
    cancelBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [state, onClose]);

  if (!state) return null;

  const tone = state.tone ?? "danger";
  const isDanger = tone === "danger";
  const items = state.items ?? [];
  const visibleItems = items.slice(0, 3);
  const extraCount = items.length - visibleItems.length;

  const badgeClass = isDanger
    ? "border-semantic-danger/30 bg-semantic-danger-muted text-semantic-danger"
    : tone === "warning"
      ? "border-semantic-warn/30 bg-semantic-warn-muted text-semantic-warn"
      : "border-line-strong bg-raised text-ink-2";

  const confirmBtnClass = isDanger
    ? "bg-semantic-danger text-white hover:opacity-90"
    : tone === "warning"
      ? "bg-ink text-white hover:opacity-90"
      : "bg-accent text-accent-fg hover:bg-accent-hover";

  return (
    <div
      className="anim-backdrop fixed inset-0 z-[75] flex items-center justify-center p-4 backdrop-blur-[2px]"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
      aria-describedby="confirm-action-desc"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal w-full max-w-md overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
        <div className="flex items-start gap-3.5 p-5 pb-4">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${badgeClass}`}
          >
            {isDanger ? (
              <Trash2 className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <AlertTriangle className="h-4 w-4" strokeWidth={1.75} />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h2 id="confirm-action-title" className="text-sm font-medium text-ink">
              {state.title}
            </h2>
            <p
              id="confirm-action-desc"
              className="mt-1 text-xs leading-relaxed text-ink-2"
            >
              {state.description}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-lg p-1 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        {visibleItems.length > 0 && (
          <div className="mx-5 mb-4 space-y-1 rounded-xl border border-line bg-base px-3 py-2.5">
            {visibleItems.map((name, idx) => (
              <div
                key={`${name}-${idx}`}
                className="truncate font-mono text-[11px] text-ink-2"
                title={name}
              >
                {name}
              </div>
            ))}
            {extraCount > 0 && (
              <div className="pt-0.5 text-[11px] text-ink-3">
                +{extraCount} more {extraCount === 1 ? "item" : "items"}
              </div>
            )}
          </div>
        )}

        {state.checkboxLabel && (
          <label className="mx-5 mb-4 flex cursor-pointer select-none items-center gap-2.5 text-xs text-ink-2">
            <input
              type="checkbox"
              checked={checked}
              onChange={(e) => setChecked(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-line-strong accent-accent"
            />
            <span>{state.checkboxLabel}</span>
          </label>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-line bg-sidebar px-5 py-3.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-line-strong bg-card px-4 text-xs font-medium text-ink transition-colors hover:bg-raised"
          >
            {state.cancelLabel ?? "Cancel"}
          </button>
          <button
            type="button"
            onClick={async () => {
              const fn = state.onConfirm;
              const opt = checked;
              onClose();
              await fn(opt);
            }}
            className={`h-9 rounded-lg px-4 text-xs font-medium transition-opacity ${confirmBtnClass}`}
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
