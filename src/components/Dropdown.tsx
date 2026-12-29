import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";

export interface MenuDropdownItem {
  label: string;
  icon?: LucideIcon;
  meta?: string;
  shortcut?: string;
  active?: boolean;
  danger?: boolean;
  dividerBefore?: boolean;
  disabled?: boolean;
  onSelect: () => void;
}

interface MenuDropdownProps {
  label: string;
  items: MenuDropdownItem[];
  isActive?: boolean;
}

/**
 * Top-bar dropdown menu with smooth slide-down & fade animation,
 * click-outside dismissal, and Escape keyboard handling.
 */
export const MenuDropdown: React.FC<MenuDropdownProps> = ({
  label,
  items,
  isActive = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex h-8 items-center gap-1 rounded-lg px-2.5 text-[13px] transition-colors ${
          open || isActive
            ? "bg-raised text-ink"
            : "text-ink-3 hover:bg-raised/60 hover:text-ink"
        }`}
      >
        <span>{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 text-ink-3 transition-transform duration-200 ${
            open ? "rotate-180 text-ink-2" : ""
          }`}
          strokeWidth={1.5}
        />
      </button>

      {open && (
        <div
          role="menu"
          className="anim-dropdown-left absolute left-0 top-[calc(100%+6px)] z-50 min-w-[220px] rounded-xl border border-line-strong bg-card p-1.5 shadow-menu"
        >
          {items.map((item, idx) => {
            const Icon = item.icon;
            return (
              <React.Fragment key={`${item.label}-${idx}`}>
                {item.dividerBefore && <div className="my-1 border-t border-line" />}
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    if (item.disabled) return;
                    item.onSelect();
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    item.danger
                      ? "text-semantic-danger hover:bg-semantic-danger-muted"
                      : item.active
                        ? "bg-accent-muted text-accent-ink"
                        : "text-ink-2 hover:bg-raised hover:text-ink"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    {Icon ? (
                      <Icon className="h-3.5 w-3.5 shrink-0 opacity-80" strokeWidth={1.5} />
                    ) : null}
                    <span className="truncate font-medium">{item.label}</span>
                  </span>

                  <span className="flex shrink-0 items-center gap-2">
                    {item.meta && (
                      <span className="font-mono text-[11px] tabular-nums text-ink-3">
                        {item.meta}
                      </span>
                    )}
                    {item.shortcut && (
                      <kbd className="rounded border border-line-strong bg-sidebar px-1.5 py-0.5 font-mono text-[10px] text-ink-3">
                        {item.shortcut}
                      </kbd>
                    )}
                    {item.active && !item.meta && (
                      <Check className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                    )}
                  </span>
                </button>
              </React.Fragment>
            );
          })}
        </div>
      )}
    </div>
  );
};

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
}

interface CustomSelectProps<T extends string> {
  id?: string;
  value: T;
  options: Array<SelectOption<T>>;
  onChange: (value: T) => void;
  ariaLabel?: string;
  className?: string;
  compact?: boolean;
}

/**
 * Styled animated replacement for native OS <select> menus so every dropdown
 * in Zentra shares consistent Doom-graphite surfaces and smooth slide-down motion.
 */
export function CustomSelect<T extends string>({
  id,
  value,
  options,
  onChange,
  ariaLabel,
  className = "",
  compact = false,
}: CustomSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    left: number;
    width: number;
    top?: number;
    bottom?: number;
    maxHeight: number;
  } | null>(null);

  useLayoutEffect(() => {
    if (!open || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow;
    if (openUp) {
      setCoords({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 160) - 8)),
        width: Math.max(rect.width, 150),
        bottom: window.innerHeight - rect.top + 6,
        maxHeight: Math.min(260, Math.max(120, spaceAbove)),
      });
    } else {
      setCoords({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(rect.width, 160) - 8)),
        width: Math.max(rect.width, 150),
        top: rect.bottom + 6,
        maxHeight: Math.min(260, Math.max(120, spaceBelow)),
      });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !containerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const current = options.find((o) => o.value === value) ?? options[0];

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className={`flex w-full items-center justify-between gap-2 rounded-lg border bg-sidebar text-left transition-colors ${
          compact ? "h-8 px-2.5 text-xs" : "h-9 px-3 text-xs"
        } ${
          open
            ? "border-accent text-ink"
            : "border-line-strong text-ink-2 hover:border-ink-3/50 hover:text-ink"
        }`}
      >
        <span className="truncate font-medium text-ink">{current?.label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-ink-3 transition-transform duration-200 ${
            open ? "rotate-180 text-accent" : ""
          }`}
          strokeWidth={1.5}
        />
      </button>

      {open &&
        coords &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={{
              left: coords.left,
              width: coords.width,
              top: coords.top,
              bottom: coords.bottom,
              maxHeight: coords.maxHeight,
            }}
            className="anim-dropdown fixed z-[110] overflow-y-auto rounded-xl border border-line-strong bg-card p-1 shadow-modal"
          >
            {options.map((option) => {
              const selected = option.value === value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                    selected
                      ? "bg-accent-muted text-accent-ink"
                      : "text-ink-2 hover:bg-raised hover:text-ink"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{option.label}</div>
                    {option.description && (
                      <div className="mt-0.5 truncate text-[11px] text-ink-3">
                        {option.description}
                      </div>
                    )}
                  </div>
                  {selected && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={2} />
                  )}
                </button>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
}
