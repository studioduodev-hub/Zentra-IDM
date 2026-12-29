import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Calendar, ChevronLeft, ChevronRight, Clock } from "lucide-react";

interface DateTimePickerProps {
  value: string; // "YYYY-MM-DDTHH:MM"
  onChange: (next: string) => void;
  ariaLabel?: string;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalValue(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function parseLocalValue(raw: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(raw || "");
  if (m) {
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  }
  const next = new Date();
  next.setMinutes(next.getMinutes() + 30, 0, 0);
  return next;
}

function formatTriggerLabel(d: Date): string {
  const monthShort = MONTHS[d.getMonth()].slice(0, 3);
  const h24 = d.getHours();
  const ampm = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 || 12;
  return `${monthShort} ${d.getDate()}, ${d.getFullYear()} · ${pad2(h12)}:${pad2(d.getMinutes())} ${ampm}`;
}

/**
 * Custom Paper Studio Calendar & Time Picker (replaces Windows WebView2's
 * ugly unstyled native `datetime-local` popup).
 */
export const DateTimePicker: React.FC<DateTimePickerProps> = ({
  value,
  onChange,
  ariaLabel = "Schedule date and time",
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  const selected = useMemo(() => parseLocalValue(value), [value]);
  const [viewYear, setViewYear] = useState(selected.getFullYear());
  const [viewMonth, setViewMonth] = useState(selected.getMonth());

  useEffect(() => {
    if (open) {
      setViewYear(selected.getFullYear());
      setViewMonth(selected.getMonth());
    }
  }, [open, selected]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const panelW = 310;
    const panelH = 382;
    const left = Math.max(12, Math.min(rect.right - panelW, window.innerWidth - panelW - 12));
    const spaceBelow = window.innerHeight - rect.bottom - 12;
    const top =
      spaceBelow >= panelH
        ? rect.bottom + 8
        : Math.max(12, rect.top - panelH - 8);
    setPos({ left, top });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!triggerRef.current?.contains(t) && !panelRef.current?.contains(t)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
    const list: Array<{ day: number; monthOffset: number }> = [];
    for (let i = firstDay - 1; i >= 0; i--) {
      list.push({ day: prevMonthDays - i, monthOffset: -1 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ day: d, monthOffset: 0 });
    }
    while (list.length % 7 !== 0 || list.length < 42) {
      list.push({ day: list.length - (firstDay + daysInMonth) + 1, monthOffset: 1 });
    }
    return list;
  }, [viewYear, viewMonth]);

  const today = new Date();
  const h24 = selected.getHours();
  const isPm = h24 >= 12;
  const h12 = h24 % 12 || 12;
  const mins = selected.getMinutes();

  const updateDate = (year: number, month: number, day: number) => {
    const next = new Date(year, month, day, selected.getHours(), selected.getMinutes(), 0, 0);
    onChange(toLocalValue(next));
  };

  const updateTime = (nextH24: number, nextMin: number) => {
    const next = new Date(selected);
    next.setHours(((nextH24 % 24) + 24) % 24, ((nextMin % 60) + 60) % 60, 0, 0);
    onChange(toLocalValue(next));
  };

  const applyPreset = (kind: "15m" | "1h" | "tomorrow9") => {
    const d = new Date();
    if (kind === "15m") d.setMinutes(d.getMinutes() + 15, 0, 0);
    else if (kind === "1h") d.setHours(d.getHours() + 1, d.getMinutes(), 0, 0);
    else {
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
    }
    onChange(toLocalValue(d));
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else setViewMonth((m) => m - 1);
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else setViewMonth((m) => m + 1);
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={`inline-flex h-8 items-center gap-2 rounded-lg border px-2.5 font-mono text-[11px] font-medium transition-colors ${
          open
            ? "border-accent bg-accent-muted text-accent-ink"
            : "border-line-strong bg-base text-ink hover:border-ink-3/60 hover:bg-raised"
        }`}
      >
        <Calendar className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} />
        <span>{formatTriggerLabel(selected)}</span>
      </button>

      {open &&
        pos &&
        createPortal(
          <div
            ref={panelRef}
            role="dialog"
            aria-label="Choose schedule date and time"
            style={{ left: pos.left, top: pos.top, width: 310 }}
            className="anim-dropdown fixed z-[120] overflow-hidden rounded-2xl border border-line-strong bg-card p-3.5 shadow-modal"
          >
            {/* Quick presets */}
            <div className="mb-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyPreset("15m")}
                className="flex-1 rounded-lg border border-line bg-base py-1 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-accent hover:bg-accent-muted hover:text-accent-ink"
              >
                +15 min
              </button>
              <button
                type="button"
                onClick={() => applyPreset("1h")}
                className="flex-1 rounded-lg border border-line bg-base py-1 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-accent hover:bg-accent-muted hover:text-accent-ink"
              >
                +1 hour
              </button>
              <button
                type="button"
                onClick={() => applyPreset("tomorrow9")}
                className="flex-1 rounded-lg border border-line bg-base py-1 text-[10.5px] font-medium text-ink-2 transition-colors hover:border-accent hover:bg-accent-muted hover:text-accent-ink"
              >
                9 AM tmrw
              </button>
            </div>

            {/* Month Header */}
            <div className="mb-2 flex items-center justify-between">
              <span className="text-[13px] font-semibold text-ink">
                {MONTHS[viewMonth]} {viewYear}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={prevMonth}
                  aria-label="Previous month"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-base text-ink-2 transition-colors hover:bg-raised hover:text-ink"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
                <button
                  type="button"
                  onClick={nextMonth}
                  aria-label="Next month"
                  className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-base text-ink-2 transition-colors hover:bg-raised hover:text-ink"
                >
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              </div>
            </div>

            {/* Weekday Row */}
            <div className="mb-1 grid grid-cols-7 text-center text-[10.5px] font-medium text-ink-3">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">
                  {w}
                </div>
              ))}
            </div>

            {/* Days Grid */}
            <div className="grid grid-cols-7 gap-0.5 text-center">
              {cells.map((cell, idx) => {
                const cellDate = new Date(viewYear, viewMonth + cell.monthOffset, cell.day);
                const isSelected =
                  cellDate.getFullYear() === selected.getFullYear() &&
                  cellDate.getMonth() === selected.getMonth() &&
                  cellDate.getDate() === selected.getDate();
                const isToday =
                  cellDate.getFullYear() === today.getFullYear() &&
                  cellDate.getMonth() === today.getMonth() &&
                  cellDate.getDate() === today.getDate();
                const isOther = cell.monthOffset !== 0;

                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      updateDate(cellDate.getFullYear(), cellDate.getMonth(), cellDate.getDate());
                      if (isOther) {
                        setViewYear(cellDate.getFullYear());
                        setViewMonth(cellDate.getMonth());
                      }
                    }}
                    className={`flex h-7 items-center justify-center rounded-lg font-mono text-[11.5px] transition-colors ${
                      isSelected
                        ? "bg-accent font-semibold text-accent-fg"
                        : isToday
                          ? "border border-accent-line bg-accent-muted font-semibold text-accent-ink"
                          : isOther
                            ? "text-ink-3/45 hover:bg-raised hover:text-ink-2"
                            : "text-ink hover:bg-raised"
                    }`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Time Controls */}
            <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-line bg-base px-3 py-2">
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
                <Clock className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} />
                <span>Time</span>
              </div>
              <div className="flex items-center gap-1 font-mono text-xs">
                <select
                  aria-label="Hour"
                  value={h12}
                  onChange={(e) => {
                    const next12 = Number(e.target.value);
                    const next24 = isPm ? (next12 % 12) + 12 : next12 % 12;
                    updateTime(next24, mins);
                  }}
                  className="h-7 rounded-md border border-line-strong bg-card px-1.5 text-ink focus:border-accent focus:outline-none"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                    <option key={h} value={h}>
                      {pad2(h)}
                    </option>
                  ))}
                </select>
                <span className="text-ink-3">:</span>
                <select
                  aria-label="Minute"
                  value={mins}
                  onChange={(e) => updateTime(h24, Number(e.target.value))}
                  className="h-7 rounded-md border border-line-strong bg-card px-1.5 text-ink focus:border-accent focus:outline-none"
                >
                  {Array.from({ length: 60 }, (_, m) => m).map((m) => (
                    <option key={m} value={m}>
                      {pad2(m)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => updateTime(isPm ? h24 - 12 : h24 + 12, mins)}
                  className="ml-0.5 h-7 rounded-md border border-accent-line bg-accent-muted px-2 font-semibold text-accent-ink transition-colors hover:bg-accent hover:text-accent-fg"
                >
                  {isPm ? "PM" : "AM"}
                </button>
              </div>
            </div>

            {/* Footer */}
            <div className="mt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => applyPreset("15m")}
                className="text-[11px] font-medium text-ink-3 transition-colors hover:text-ink"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="h-8 rounded-lg bg-accent px-4 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
              >
                Done
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
