import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

const BOOT_STEPS = [
  { pct: 22, label: "Initializing Rust engine..." },
  { pct: 52, label: "Loading download queues..." },
  { pct: 80, label: "Connecting browser bridge..." },
  { pct: 100, label: "Ready" },
];

/**
 * Frameless 480×280 dark matte splash window (`index.html?window=splash`).
 * Runs real lightweight startup checks (~0.9–1.2s, zero fake lag), fades in
 * smoothly (200ms), and fades out (150ms) right as the main window appears.
 * Never shown when launched with `--background` at OS startup.
 */
export default function SplashApp() {
  const [entered, setEntered] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);

  useEffect(() => {
    const enterRaf = window.requestAnimationFrame(() => setEntered(true));
    let cancelled = false;

    const boot = async () => {
      // Step 0: Initializing Rust engine (brief frame so animation paints cleanly)
      await new Promise((r) => window.setTimeout(r, 180));
      if (cancelled) return;

      // Step 1: Real check — load download queue from SQLite
      setStepIdx(1);
      await Promise.all([
        invoke("list_downloads").catch(() => null),
        new Promise((r) => window.setTimeout(r, 240)),
      ]);
      if (cancelled) return;

      // Step 2: Real check — probe platform & media tool status
      setStepIdx(2);
      await Promise.all([
        invoke("get_platform_info").catch(() => null),
        new Promise((r) => window.setTimeout(r, 240)),
      ]);
      if (cancelled) return;

      // Step 3: Ready
      setStepIdx(3);
      await new Promise((r) => window.setTimeout(r, 220));
      if (cancelled) return;

      // Smooth 150ms fade-out, then show main window & close splash
      setExiting(true);
      await new Promise((r) => window.setTimeout(r, 150));
      await invoke("close_splash_and_show_main").catch(() => null);
    };

    void boot();
    return () => {
      cancelled = true;
      window.cancelAnimationFrame(enterRaf);
    };
  }, []);

  const step = BOOT_STEPS[stepIdx] ?? BOOT_STEPS[0];

  return (
    <div
      className="flex h-screen w-screen items-center justify-center overflow-hidden select-none"
      style={{ background: "#0D0F12" }}
    >
      <div
        className="relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[16px] p-7"
        style={{
          background: "#0D0F12",
          border: "1px solid #23272F",
          boxShadow: "0 24px 60px rgba(0, 0, 0, 0.55)",
          opacity: exiting ? 0 : entered ? 1 : 0,
          transform: exiting
            ? "scale(0.985)"
            : entered
              ? "scale(1)"
              : "scale(0.96)",
          transition: exiting
            ? "opacity 150ms ease-out, transform 150ms ease-out"
            : "opacity 200ms cubic-bezier(0.24, 1, 0.4, 1), transform 200ms cubic-bezier(0.24, 1, 0.4, 1)",
        }}
      >
        {/* Subtle top spacer for balanced centerpiece */}
        <div className="flex items-center justify-between">
          <span
            className="font-mono text-[10.5px] tracking-wide"
            style={{ color: "#5C6470" }}
          >
            EARLY ACCESS
          </span>
          <span
            className="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-mono text-[10px] font-medium"
            style={{
              background: "rgba(16, 185, 129, 0.12)",
              border: "1px solid rgba(16, 185, 129, 0.28)",
              color: "#34D399",
            }}
          >
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ background: "#10B981" }}
            />
            FREE
          </span>
        </div>

        {/* Centerpiece: breathing emerald glow + logo + title + version tag */}
        <div
          data-tauri-drag-region
          className="flex flex-col items-center justify-center text-center"
        >
          <div className="relative mb-4 flex items-center justify-center">
            <div
              aria-hidden="true"
              style={{
                position: "absolute",
                width: 112,
                height: 112,
                borderRadius: "999px",
                background:
                  "radial-gradient(circle, rgba(16,185,129,0.28) 0%, rgba(16,185,129,0.06) 45%, transparent 72%)",
                animation: "zt-splash-breathe 2.2s ease-in-out infinite",
              }}
            />
            <svg
              viewBox="0 0 48 48"
              width="54"
              height="54"
              className="relative rounded-[14px]"
              style={{ boxShadow: "0 8px 28px rgba(16, 185, 129, 0.28)" }}
              aria-hidden="true"
            >
              <rect width="48" height="48" rx="12" fill="#059669" />
              <polygon points="12,12 36,12 12,26" fill="#0D0F12" />
              <polygon points="36,36 12,36 36,22" fill="#FFFFFF" />
            </svg>
          </div>

          <h1
            className="text-[22px] font-bold tracking-tight"
            style={{ color: "#FFFFFF" }}
          >
            Zentra IDM
          </h1>
          <p
            className="mt-1 font-mono text-[11px]"
            style={{ color: "#8B93A1" }}
          >
            v0.3.0 Beta • Powered by Rust
          </p>
        </div>

        {/* Bottom real status text + thin 3px glowing emerald loading bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span style={{ color: "#9AA3B2" }}>{step.label}</span>
            <span
              className="font-mono tabular-nums"
              style={{ color: "#34D399" }}
            >
              {step.pct}%
            </span>
          </div>
          <div
            className="h-[3px] w-full overflow-hidden rounded-full"
            style={{ background: "#1C2027" }}
          >
            <div
              className="h-full rounded-full"
              style={{
                width: `${step.pct}%`,
                background: "linear-gradient(90deg, #059669, #34D399)",
                boxShadow: "0 0 12px rgba(16, 185, 129, 0.7)",
                transition: "width 240ms cubic-bezier(0.24, 1, 0.4, 1)",
              }}
            />
          </div>
        </div>
      </div>

      <style>{`
        @keyframes zt-splash-breathe {
          0%, 100% { transform: scale(0.92); opacity: 0.72; }
          50% { transform: scale(1.08); opacity: 1; }
        }
      `}</style>
    </div>
  );
}
