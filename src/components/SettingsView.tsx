import React, { useEffect, useMemo, useState } from "react";
import {
  Activity,
  BarChart3,
  Bell,
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Info,
  Keyboard,
  Layers,
  LayoutGrid,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Terminal,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import type { UpdateCheckResult } from "../utils/backend";
import { BrandLogo } from "./BrandLogo";
import { CustomSelect } from "./Dropdown";
import { McpCliPanel } from "./McpCliPanel";
import { StatisticsPanel } from "./StatisticsPanel";
import type {
  AppSettings,
  DownloadStatsReport,
  NotificationKind,
  NotificationPosition,
  RowDensity,
  SpeedScaleMode,
  UiMode,
} from "../types/download";

export type SettingsSectionId =
  | "general"
  | "appearance"
  | "downloads"
  | "categories"
  | "network"
  | "browser"
  | "mcp"
  | "statistics"
  | "shortcuts"
  | "notifications"
  | "about";

interface SettingsViewProps {
  isOpen: boolean;
  onClose: () => void;
  settings: AppSettings;
  platformLabel: string;
  initialSection?: SettingsSectionId;
  isDesktop: boolean;
  stats: DownloadStatsReport | null;
  statsLoading: boolean;
  onRefreshStats: () => void;
  onRequestResetStats: () => void;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onResetDefaults: () => void;
  onExportDiagnostics: () => void;
  onExportQueue?: () => void;
  onImportQueue?: (file: File) => void;
  onCheckUpdates?: () => Promise<UpdateCheckResult>;
  onOpenExternalUrl?: (url: string) => void;
  onClearCompleted: () => void;
  onTestNotification: (kind: NotificationKind) => void;
  completedCount: number;
}

interface NavGroup {
  label: string;
  items: Array<{
    id: SettingsSectionId;
    label: string;
    icon: LucideIcon;
    keywords: string;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Preferences",
    items: [
      { id: "general", label: "General", icon: Settings, keywords: "layout mode startup behavior" },
      { id: "appearance", label: "Appearance", icon: Palette, keywords: "widget speed disk density motion theme" },
      { id: "notifications", label: "Notifications", icon: Bell, keywords: "alerts complete error toast" },
      { id: "shortcuts", label: "Keyboard shortcuts", icon: Keyboard, keywords: "keys hotkeys search add escape" },
    ],
  },
  {
    label: "Engine",
    items: [
      { id: "downloads", label: "Downloads", icon: FolderOpen, keywords: "folder conflict rename delete verify part" },
      { id: "categories", label: "Categories", icon: LayoutGrid, keywords: "folders sorting pictures videos music documents games apps" },
      { id: "network", label: "Speed & connections", icon: Activity, keywords: "speed limit connections concurrent timeout retry scale" },
      { id: "browser", label: "Browser integration", icon: Globe, keywords: "chrome edge extension clipboard privacy handoff" },
    ],
  },
  {
    label: "Tools & Data",
    items: [
      { id: "statistics", label: "Statistics", icon: BarChart3, keywords: "history total bytes chart sites categories deleted files" },
      { id: "mcp", label: "MCP & CLI", icon: Terminal, keywords: "mcp ai agent claude cursor antigravity api cli stdio" },
      { id: "about", label: "About Zentra", icon: Info, keywords: "version diagnostics export reset defaults" },
    ],
  },
];

const SwitchRow: React.FC<{
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ title, description, checked, onChange }) => (
  <div className="flex items-center justify-between gap-4 px-4 py-3.5">
    <div className="min-w-0">
      <div className="text-[13px] font-medium text-ink">{title}</div>
      <div className="mt-0.5 text-xs leading-relaxed text-ink-3">{description}</div>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={title}
      onClick={() => onChange(!checked)}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors duration-200 ${
        checked ? "border-accent bg-accent" : "border-line-strong bg-raised"
      }`}
    >
      <span
        className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-transform duration-200 ${
          checked
            ? "left-0.5 translate-x-4 bg-accent-fg"
            : "left-0.5 translate-x-0 bg-ink-2"
        }`}
      />
    </button>
  </div>
);

function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (val: T) => void;
}) {
  return (
    <div className="inline-flex shrink-0 items-center rounded-full border border-line-strong bg-sidebar p-0.5">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
              active
                ? "bg-accent text-accent-fg"
                : "text-ink-2 hover:text-ink"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

const SelectCard: React.FC<{
  selected: boolean;
  icon: LucideIcon;
  title: string;
  description: string;
  onClick: () => void;
}> = ({ selected, icon: Icon, title, description, onClick }) => (
  <button
    type="button"
    onClick={onClick}
    className={`rounded-xl border p-4 text-left transition-colors ${
      selected
        ? "border-accent bg-accent-muted"
        : "border-line-strong bg-card hover:border-ink-3/50 hover:bg-raised/60"
    }`}
  >
    <Icon
      className={`mb-2.5 h-4 w-4 ${selected ? "text-accent-ink" : "text-ink-3"}`}
      strokeWidth={1.5}
    />
    <div className="text-[13px] font-medium text-ink">{title}</div>
    <p className="mt-1 text-xs leading-relaxed text-ink-3">{description}</p>
  </button>
);

export const SettingsView: React.FC<SettingsViewProps> = ({
  isOpen,
  onClose,
  settings,
  platformLabel,
  initialSection = "general",
  isDesktop,
  stats,
  statsLoading,
  onRefreshStats,
  onRequestResetStats,
  onUpdate,
  onResetDefaults,
  onExportDiagnostics,
  onExportQueue,
  onImportQueue,
  onCheckUpdates,
  onOpenExternalUrl,
  onClearCompleted,
  onTestNotification,
  completedCount,
}) => {
  const [section, setSection] = useState<SettingsSectionId>(initialSection);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [query, setQuery] = useState("");
  const [savedFlash, setSavedFlash] = useState(false);

  const applyUpdate = (patch: Partial<AppSettings>) => {
    onUpdate(patch);
    setSavedFlash(true);
    window.setTimeout(() => setSavedFlash(false), 1200);
  };

  useEffect(() => {
    if (isOpen) {
      setSection(initialSection);
      setQuery("");
    }
  }, [isOpen, initialSection]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return NAV_GROUPS;
    return NAV_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          item.label.toLowerCase().includes(q) ||
          item.keywords.toLowerCase().includes(q)
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  if (!isOpen) return null;

  return (
    <div
      className="anim-backdrop fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="anim-modal flex h-[min(680px,92vh)] w-full max-w-[900px] flex-col overflow-hidden rounded-2xl border border-line-strong bg-base shadow-modal md:flex-row">
        {/* Left Navigation Pane (horizontal strip on small screens) */}
        <aside className="flex w-full shrink-0 flex-col border-b border-line bg-sidebar p-2.5 md:w-56 md:border-b-0 md:border-r md:p-3">
          <div className="relative mb-2.5 md:mb-3">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-3"
              strokeWidth={1.5}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search settings"
              aria-label="Search settings"
              className="h-8 w-full rounded-lg border border-line-strong bg-base pl-8 pr-8 text-xs text-ink placeholder-ink-3 focus:border-accent focus:outline-none md:pr-2.5"
            />
          </div>

          <div className="flex min-h-0 flex-1 gap-1 overflow-x-auto pb-1 md:flex-col md:space-y-4 md:overflow-y-auto md:overflow-x-hidden md:pb-0 md:pr-0.5">
            {filteredGroups.map((group) => (
              <div key={group.label} className="flex shrink-0 items-center gap-1 md:block">
                <div className="mb-1.5 hidden px-2.5 text-[11px] font-medium text-ink-3 md:block">
                  {group.label}
                </div>
                <div className="flex gap-1 md:block md:space-y-0.5">
                  {group.items.map(({ id, label, icon: Icon }) => {
                    const active = section === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setSection(id)}
                        className={`flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-left text-xs transition-colors md:w-full md:gap-2.5 md:text-[13px] ${
                          active
                            ? "bg-raised font-medium text-ink shadow-active"
                            : "text-ink-2 hover:bg-raised/50 hover:text-ink"
                        }`}
                      >
                        <Icon
                          className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-ink-3"}`}
                          strokeWidth={1.5}
                        />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            {filteredGroups.length === 0 && (
              <div className="px-2.5 py-6 text-center text-xs text-ink-3">
                No matching sections
              </div>
            )}
          </div>

          {/* Bottom identity strip */}
          <div className="mt-3 hidden items-center gap-2.5 rounded-xl border border-line bg-card px-2.5 py-2 md:flex">
            <BrandLogo size={24} />
            <div className="min-w-0 leading-tight">
              <div className="truncate text-xs font-medium text-ink">Zentra</div>
              <div className="truncate font-mono text-[10px] text-ink-3">
                v0.3.0 · Local
              </div>
            </div>
          </div>
        </aside>

        {/* Right Content Pane */}
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div className="absolute right-4 top-4 z-10 flex items-center gap-2">
            {savedFlash && (
              <span className="inline-flex items-center gap-1 rounded-full border border-accent-line bg-accent-muted px-2.5 py-1 text-[11px] font-medium text-accent-ink">
                <Check className="h-3 w-3" strokeWidth={2.25} />
                Saved
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close settings"
              className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
            >
              <X className="h-4 w-4" strokeWidth={1.5} />
            </button>
          </div>

          <div key={section} className="anim-view flex-1 overflow-y-auto px-5 py-6 sm:px-8">
            {section === "general" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">General</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Configure interface layout, download behavior, and startup defaults.
                  </p>
                </div>

                <div>
                  <div className="mb-2.5 text-xs font-medium text-ink-2">Interface layout</div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <SelectCard
                      selected={settings.uiMode === "standard"}
                      icon={Sliders}
                      title="Standard"
                      description="Simplified download view with clean progress and safe defaults."
                      onClick={() => applyUpdate({ uiMode: "standard" as UiMode })}
                    />
                    <SelectCard
                      selected={settings.uiMode === "power"}
                      icon={Layers}
                      title="Power user"
                      description="Full queue controls, connection caps, and server validator metadata."
                      onClick={() => applyUpdate({ uiMode: "power" as UiMode })}
                    />
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 text-xs font-medium text-ink-2">Default actions</div>
                  <div className="divide-y divide-line rounded-xl border border-line bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Filename conflicts</div>
                        <div className="mt-0.5 text-xs text-ink-3">
                          Existing files are never overwritten — Zentra automatically appends (1), (2), etc.
                        </div>
                      </div>
                      <span className="rounded-full border border-accent-line bg-accent-muted px-2.5 py-1 text-[11px] font-medium text-accent-ink">
                        Auto-rename active
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-medium text-ink">New downloads</div>
                        <div className="mt-0.5 text-xs text-ink-3">
                          Confirm destination folder and filename before starting.
                        </div>
                      </div>
                      <SegmentedControl<"confirm" | "instant">
                        value={settings.askEveryTime ? "confirm" : "instant"}
                        onChange={(val) => applyUpdate({ askEveryTime: val === "confirm" })}
                        options={[
                          { value: "confirm", label: "Confirm" },
                          { value: "instant", label: "Quick" },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 text-xs font-medium text-ink-2">Application</div>
                  <div className="divide-y divide-line rounded-xl border border-line bg-card">
                    <SwitchRow
                      title="Launch Zentra on startup"
                      description="Opens Zentra automatically in the background tray when you sign in. Disable anytime."
                      checked={settings.startWithSystem}
                      onChange={(v) => applyUpdate({ startWithSystem: v })}
                    />
                    <SwitchRow
                      title="Show splash screen on startup"
                      description="Shows the frameless Zentra IDM boot card on manual launch (always skipped when starting silently in tray)."
                      checked={settings.showSplashOnStartup}
                      onChange={(v) => applyUpdate({ showSplashOnStartup: v })}
                    />
                    <SwitchRow
                      title="Confirm before deleting history"
                      description="Ask for confirmation before removing entries from the download list."
                      checked={settings.confirmBeforeDelete}
                      onChange={(v) => applyUpdate({ confirmBeforeDelete: v })}
                    />
                  </div>
                </div>
              </div>
            )}

            {section === "appearance" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Appearance</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Configure table row spacing and motion preferences.
                  </p>
                </div>

                <div>
                  <div className="mb-2.5 text-xs font-medium text-ink-2">Table density</div>
                  <div className="divide-y divide-line rounded-xl border border-line bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Row height</div>
                        <div className="mt-0.5 text-xs text-ink-3">
                          Switch between spacious 56px rows and denser 44px rows.
                        </div>
                      </div>
                      <SegmentedControl<RowDensity>
                        value={settings.rowDensity}
                        onChange={(val) => applyUpdate({ rowDensity: val })}
                        options={[
                          { value: "comfortable", label: "Comfortable" },
                          { value: "compact", label: "Compact" },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-2.5 text-xs font-medium text-ink-2">Motion</div>
                  <div className="divide-y divide-line rounded-xl border border-line bg-card">
                    <SwitchRow
                      title="Reduce motion"
                      description="Minimize slide-down dropdown, modal, and view transitions."
                      checked={settings.reduceMotion}
                      onChange={(v) => applyUpdate({ reduceMotion: v })}
                    />
                  </div>
                </div>
              </div>
            )}

            {section === "downloads" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Downloads</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Manage where files are saved and how partial or finished files are handled.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <div className="space-y-2 px-4 py-4">
                    <div className="text-[13px] font-medium text-ink">
                      Default download folder
                    </div>
                    <div className="flex h-9 w-full items-center justify-between rounded-lg border border-line-strong bg-sidebar px-3 text-xs text-ink">
                      <span className="font-medium">Downloads / Zentra</span>
                      <span className="text-[11px] text-ink-3">Auto-sorted by type</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">Conflict strategy</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        Zentra never silently overwrites an existing completed file.
                      </div>
                    </div>
                    <span className="rounded-full border border-accent-line bg-accent-muted px-2.5 py-1 text-[11px] font-medium text-accent-ink">
                      Auto-rename (1), (2)…
                    </span>
                  </div>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <SwitchRow
                    title="Auto-categorize subfolders"
                    description="Automatically sort into Downloads/Zentra/{Applications, Videos, Pictures, Music, Documents, Games, Others}."
                    checked={settings.autoCategorizeSubfolders}
                    onChange={(v) => applyUpdate({ autoCategorizeSubfolders: v })}
                  />
                  <SwitchRow
                    title="Open folder on completion"
                    description="Reveal the containing folder once a download finishes (never executes files)."
                    checked={settings.autoOpenFolderOnComplete}
                    onChange={(v) => applyUpdate({ autoOpenFolderOnComplete: v })}
                  />
                  <SwitchRow
                    title="Verify file size on completion"
                    description="Compare final bytes with Content-Length when reported by the server."
                    checked={settings.verifyContentLength}
                    onChange={(v) => applyUpdate({ verifyContentLength: v })}
                  />
                  <SwitchRow
                    title="Clean partial files on cancel"
                    description="Remove temporary .zentra.part data when you explicitly cancel."
                    checked={settings.cleanTempOnCancel}
                    onChange={(v) => applyUpdate({ cleanTempOnCancel: v })}
                  />
                  <SwitchRow
                    title="Scan with Windows Defender"
                    description="Automatically scan newly completed files with Windows Defender (Windows only)."
                    checked={settings.autoDefenderScan}
                    onChange={(v) => applyUpdate({ autoDefenderScan: v })}
                  />
                </div>

                {(onExportQueue || onImportQueue) && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-card px-4 py-3.5">
                    <div>
                      <div className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
                        <ShieldCheck className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} />
                        Queue backup (Export / Import)
                      </div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        Save your download links to JSON before reinstalling Windows.
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {onExportQueue && (
                        <button
                          type="button"
                          onClick={onExportQueue}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-base px-3 text-xs font-medium text-ink transition-colors hover:bg-raised"
                        >
                          <Download className="h-3.5 w-3.5" strokeWidth={1.6} />
                          Export JSON
                        </button>
                      )}
                      {onImportQueue && (
                        <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-line-strong bg-card px-3 text-xs font-medium text-ink transition-colors hover:bg-raised">
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.6} />
                          Import JSON
                          <input
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            onChange={(e) => {
                              const file = e.target.files?.[0];
                              if (file) onImportQueue(file);
                              e.target.value = "";
                            }}
                          />
                        </label>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between rounded-xl border border-line bg-card px-4 py-3.5">
                  <div>
                    <div className="text-[13px] font-medium text-ink">Completed history</div>
                    <div className="mt-0.5 text-xs text-ink-3">
                      Removes list entries only. Completed files remain on disk.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={completedCount === 0}
                    onClick={onClearCompleted}
                    className="rounded-lg border border-line-strong bg-raised px-3 py-1.5 text-xs font-medium text-ink-2 transition-colors hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    Clear ({completedCount})
                  </button>
                </div>
              </div>
            )}

            {section === "network" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Network</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Tune concurrency, speed limits, retries, and the live KB/s graph scale.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="max-concurrent" className="mb-1.5 block text-xs text-ink-2">
                        Max concurrent downloads
                      </label>
                      <input
                        id="max-concurrent"
                        type="number"
                        min={1}
                        max={8}
                        value={settings.maxConcurrentDownloads}
                        onChange={(e) =>
                          applyUpdate({
                            maxConcurrentDownloads: Math.min(8, Math.max(1, Number(e.target.value) || 1)),
                          })
                        }
                        className="h-9 w-full rounded-lg border border-line-strong bg-sidebar px-3 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="connections-cap" className="mb-1.5 block text-xs text-ink-2">
                        Connections per file (up to 16)
                      </label>
                      <input
                        id="connections-cap"
                        type="number"
                        min={1}
                        max={16}
                        value={settings.connectionsPerDownload}
                        onChange={(e) =>
                          applyUpdate({
                            connectionsPerDownload: Math.min(16, Math.max(1, Number(e.target.value) || 1)),
                          })
                        }
                        className="h-9 w-full rounded-lg border border-line-strong bg-sidebar px-3 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="speed-limit" className="mb-1.5 block text-xs text-ink-2">
                        Speed limit (KB/s, 0 = off)
                      </label>
                      <input
                        id="speed-limit"
                        type="number"
                        min={0}
                        step={128}
                        value={settings.globalSpeedLimitKbps}
                        onChange={(e) =>
                          applyUpdate({ globalSpeedLimitKbps: Math.max(0, Number(e.target.value) || 0) })
                        }
                        className="h-9 w-full rounded-lg border border-line-strong bg-sidebar px-3 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                    <div>
                      <label htmlFor="timeout-sec" className="mb-1.5 block text-xs text-ink-2">
                        Request timeout (sec)
                      </label>
                      <input
                        id="timeout-sec"
                        type="number"
                        min={5}
                        max={180}
                        value={settings.requestTimeoutSec}
                        onChange={(e) =>
                          applyUpdate({
                            requestTimeoutSec: Math.min(180, Math.max(5, Number(e.target.value) || 30)),
                          })
                        }
                        className="h-9 w-full rounded-lg border border-line-strong bg-sidebar px-3 font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">Max retries</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        Avoids endless retry loops on expired or blocked links.
                      </div>
                    </div>
                    <input
                      aria-label="Max retries"
                      type="number"
                      min={0}
                      max={10}
                      value={settings.maxRetries}
                      onChange={(e) =>
                        applyUpdate({
                          maxRetries: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                        })
                      }
                      className="h-8 w-20 rounded-lg border border-line-strong bg-sidebar px-2.5 text-right font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">Speed graph scale</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        Set the vertical ceiling for the sidebar Internet speed monitor.
                      </div>
                    </div>
                    <div className="w-52">
                      <CustomSelect<SpeedScaleMode>
                        compact
                        value={settings.speedScaleMode}
                        onChange={(val) => applyUpdate({ speedScaleMode: val })}
                        options={[
                          { value: "auto", label: "Auto (0–100 KB/s or MB/s)" },
                          { value: "100-kbps", label: "0 – 100 KB/s" },
                          { value: "1000-kbps", label: "0 – 1000 KB/s" },
                          { value: "100-mbps", label: "0 – 100 MB/s" },
                        ]}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {section === "browser" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Browser integration</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Automatically intercept browser downloads and choose which file types Zentra captures.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <SwitchRow
                    title="Automatic download interception"
                    description="Catch Chrome and Edge downloads automatically and open the Zentra confirmation popup."
                    checked={settings.browserIntegrationEnabled}
                    onChange={(v) => applyUpdate({ browserIntegrationEnabled: v })}
                  />
                  <SwitchRow
                    title="Intercept all file types (including images)"
                    description="On by default — captures installers, archives, videos, audio, docs, AI models, and pictures."
                    checked={settings.interceptAllFileTypes}
                    onChange={(v) => applyUpdate({ interceptAllFileTypes: v })}
                  />
                  {!settings.interceptAllFileTypes && (
                    <div className="px-4 py-3.5">
                      <label
                        htmlFor="intercept-file-types"
                        className="mb-1.5 block text-[13px] font-medium text-ink"
                      >
                        File-type filter (extensions)
                      </label>
                      <textarea
                        id="intercept-file-types"
                        rows={3}
                        value={settings.interceptFileTypes}
                        onChange={(e) => applyUpdate({ interceptFileTypes: e.target.value })}
                        placeholder="exe,msi,zip,pdf,mp4,mp3,png,jpg,webp,gguf,safetensors"
                        className="w-full rounded-lg border border-line-strong bg-sidebar p-2.5 font-mono text-xs text-ink focus:border-accent focus:outline-none"
                      />
                      <div className="mt-1 text-[11px] text-ink-3">
                        Comma-separated list. Only matching extensions are intercepted when “Intercept all” is off.
                      </div>
                    </div>
                  )}
                  <SwitchRow
                    title="Clipboard URL monitoring (desktop app only)"
                    description="Available in the compiled desktop app. Browser tabs cannot monitor OS clipboard silently."
                    checked={settings.clipboardMonitoring}
                    onChange={(v) => applyUpdate({ clipboardMonitoring: v })}
                  />
                </div>

                <div className="rounded-xl border border-line bg-card p-4 text-xs leading-relaxed text-ink-3">
                  Only <span className="font-mono text-ink-2">http://</span> and{" "}
                  <span className="font-mono text-ink-2">https://</span> URLs are accepted.
                  If Zentra is offline, Chrome/Edge keeps your download normally so nothing is lost.
                </div>
              </div>
            )}

            {section === "notifications" && (
              <div className="max-w-xl space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-medium text-ink">Notifications</h2>
                    <p className="mt-1 text-xs text-ink-3">
                      Customize pop-in alerts for download start, finish, pause, and failure events.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onTestNotification("completed")}
                    className="rounded-lg border border-accent-line bg-accent-muted px-3 py-1.5 text-xs font-medium text-accent-ink transition-colors hover:bg-accent/15"
                  >
                    Send test alert
                  </button>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <SwitchRow
                    title="Enable notifications"
                    description="Master switch for all Zentra in-app and desktop alerts."
                    checked={settings.enableNotifications}
                    onChange={(v) => applyUpdate({ enableNotifications: v })}
                  />
                  <SwitchRow
                    title="Download started"
                    description="Show a confirmation alert when a transfer begins."
                    checked={settings.notifyOnStart}
                    onChange={(v) => applyUpdate({ notifyOnStart: v })}
                  />
                  <SwitchRow
                    title="Download completed"
                    description="Alert when a file finishes saving and passes size verification."
                    checked={settings.notifyOnComplete}
                    onChange={(v) => applyUpdate({ notifyOnComplete: v })}
                  />
                  <SwitchRow
                    title="Download paused"
                    description="Notify when you pause an active download or stop all transfers."
                    checked={settings.notifyOnPause}
                    onChange={(v) => applyUpdate({ notifyOnPause: v })}
                  />
                  <SwitchRow
                    title="Download failed"
                    description="Show an error alert when a link fails or loses connection."
                    checked={settings.notifyOnFail}
                    onChange={(v) => applyUpdate({ notifyOnFail: v })}
                  />
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card">
                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">Popup position</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        Choose which corner displays animated alerts.
                      </div>
                    </div>
                    <SegmentedControl<NotificationPosition>
                      value={settings.notificationPosition}
                      onChange={(val) => applyUpdate({ notificationPosition: val })}
                      options={[
                        { value: "bottom-right", label: "Bottom right" },
                        { value: "top-right", label: "Top right" },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
                    <div>
                      <div className="text-[13px] font-medium text-ink">Auto-dismiss duration</div>
                      <div className="mt-0.5 text-xs text-ink-3">
                        How long alerts stay visible before fading out (2–8 seconds).
                      </div>
                    </div>
                    <input
                      aria-label="Notification duration seconds"
                      type="number"
                      min={2}
                      max={8}
                      value={settings.notificationDurationSec}
                      onChange={(e) =>
                        applyUpdate({
                          notificationDurationSec: Math.min(
                            8,
                            Math.max(2, Number(e.target.value) || 4)
                          ),
                        })
                      }
                      className="h-8 w-20 rounded-lg border border-line-strong bg-sidebar px-2.5 text-right font-mono text-xs tabular-nums text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {section === "shortcuts" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Keyboard shortcuts</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Navigate Zentra quickly without leaving the keyboard.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card text-[13px]">
                  {[
                    { action: "Toggle sidebar", keys: "Ctrl + B" },
                    { action: "Focus search", keys: "Ctrl + K" },
                    { action: "Add new URL", keys: "Ctrl + N" },
                    { action: "Open settings", keys: "Ctrl + ," },
                    { action: "File properties", keys: "F2" },
                    { action: "Open completed file", keys: "Enter" },
                    { action: "Pause / resume", keys: "Space" },
                    { action: "Move to trash", keys: "Del" },
                    { action: "Close modal, menu, or drawer", keys: "Esc" },
                  ].map((row) => (
                    <div key={row.action} className="flex items-center justify-between px-4 py-3.5">
                      <span className="text-ink-2">{row.action}</span>
                      <kbd className="rounded-md border border-line-strong bg-sidebar px-2 py-1 font-mono text-[11px] text-ink">
                        {row.keys}
                      </kbd>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {section === "categories" && (
              <div className="max-w-xl space-y-6">
                <div>
                  <h2 className="text-lg font-medium text-ink">Smart categories</h2>
                  <p className="mt-1 text-xs text-ink-3">
                    Zentra automatically creates and sorts downloads inside{" "}
                    <span className="font-mono text-ink-2">Downloads\Zentra\</span>.
                  </p>
                </div>

                <div className="divide-y divide-line rounded-xl border border-line bg-card text-xs">
                  {[
                    { folder: "Applications", exts: ".exe, .msi, .dmg, .pkg, .apk, .deb" },
                    { folder: "Videos", exts: ".mp4, .mkv, .avi, .mov, .webm" },
                    { folder: "Pictures", exts: ".jpg, .jpeg, .png, .webp, .gif, .svg" },
                    { folder: "Music", exts: ".mp3, .wav, .flac, .aac, .m4a, .opus" },
                    { folder: "Documents", exts: ".pdf, .doc, .docx, .ppt, .pptx, .xlsx, .txt" },
                    { folder: "Games", exts: ".iso, .pak, .rom, .nsp, .xci" },
                    { folder: "Others", exts: "Fallback for archives and any other file type" },
                  ].map((row) => (
                    <div key={row.folder} className="flex items-center justify-between gap-4 px-4 py-3">
                      <span className="font-medium text-ink">{row.folder}</span>
                      <span className="font-mono text-[11px] text-ink-3">{row.exts}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {section === "statistics" && (
              <StatisticsPanel
                stats={stats}
                loading={statsLoading}
                isDesktop={isDesktop}
                onRefresh={onRefreshStats}
                onRequestReset={onRequestResetStats}
              />
            )}

            {section === "mcp" && <McpCliPanel />}

            {section === "about" && (
              <div className="max-w-xl space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-lg font-medium text-ink">About Zentra</h2>
                      <span className="inline-flex items-center gap-1 rounded-full border border-accent-line bg-accent-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent-ink">
                        v0.3.0 Beta · Free
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-ink-3">
                      Open-source MIT edition by Zero Gravity Coder (DuoDev Studio).
                    </p>
                  </div>
                  {onCheckUpdates && (
                    <button
                      type="button"
                      disabled={updateChecking}
                      onClick={async () => {
                        setUpdateChecking(true);
                        try {
                          const res = await onCheckUpdates();
                          setUpdateResult(res);
                        } finally {
                          setUpdateChecking(false);
                        }
                      }}
                      className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-card px-3 text-xs font-medium text-ink transition-colors hover:bg-raised disabled:opacity-50"
                    >
                      {updateChecking ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-accent" strokeWidth={1.8} />
                      ) : (
                        <RefreshCw className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.7} />
                      )}
                      {updateChecking ? "Checking…" : "Check for updates"}
                    </button>
                  )}
                </div>

                {updateResult && (
                  <div
                    className={`rounded-xl border px-4 py-3 text-xs ${
                      updateResult.error
                        ? "border-semantic-warn/30 bg-semantic-warn-muted text-ink-2"
                        : updateResult.updateAvailable
                          ? "border-accent-line bg-accent-muted text-ink"
                          : "border-line bg-card text-ink-2"
                    }`}
                  >
                    {updateResult.error ? (
                      <span>{updateResult.error}</span>
                    ) : updateResult.updateAvailable ? (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-medium text-accent-ink">
                          New release available: v{updateResult.latestVersion}
                        </span>
                        <button
                          type="button"
                          onClick={() => onOpenExternalUrl?.(updateResult.releaseUrl)}
                          className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-fg hover:bg-accent-hover"
                        >
                          Download
                          <ExternalLink className="h-3 w-3" strokeWidth={1.8} />
                        </button>
                      </div>
                    ) : (
                      <span>
                        You&apos;re up to date on <strong>v{updateResult.currentVersion} Beta</strong>.
                        {updateResult.notes ? ` — ${updateResult.notes}` : ""}
                      </span>
                    )}
                  </div>
                )}

                <div className="divide-y divide-line rounded-xl border border-line bg-card text-[13px]">
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-ink-2">Product</span>
                    <span className="font-medium text-ink">Zentra Download Manager</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-ink-2">Version</span>
                    <span className="font-mono tabular-nums text-ink">0.3.0 Beta (Free)</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-ink-2">License</span>
                    <span className="font-mono text-xs text-ink-2">MIT (Open Source)</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3">
                    <span className="text-ink-2">Runtime</span>
                    <span className="font-mono text-xs text-ink-2">{platformLabel}</span>
                  </div>
                </div>

                {/* Early Access note */}
                <div className="rounded-xl border border-line bg-sidebar px-4 py-3 text-xs leading-relaxed text-ink-2">
                  <strong className="text-ink">Early Access (Free v1 Beta):</strong> Core downloading,
                  browser extension, and local MCP stay free and open source under MIT. Optional
                  future Pro / v2 tools may be offered separately later.
                </div>

                {/* Community Links */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => onOpenExternalUrl?.("https://www.youtube.com/@ZeroGravityCoder")}
                    className="flex items-center justify-between rounded-xl border border-line bg-card px-4 py-3 text-left text-xs transition-colors hover:border-accent-line hover:bg-raised/60"
                  >
                    <div>
                      <div className="font-medium text-ink">YouTube Channel</div>
                      <div className="text-[11px] text-ink-3">Zero Gravity Coder</div>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onOpenExternalUrl?.("https://github.com/studioduodev-hub/Zentra-IDM")
                    }
                    className="flex items-center justify-between rounded-xl border border-line bg-card px-4 py-3 text-left text-xs transition-colors hover:border-accent-line hover:bg-raised/60"
                  >
                    <div>
                      <div className="font-medium text-ink">GitHub Repository</div>
                      <div className="text-[11px] text-ink-3">studioduodev-hub/Zentra-IDM</div>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 text-ink-3" strokeWidth={1.6} />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onExportDiagnostics}
                    className="flex h-9 items-center gap-2 rounded-lg bg-accent px-4 text-xs font-medium text-accent-fg transition-colors hover:bg-accent-hover"
                  >
                    <Download className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Export diagnostics JSON
                  </button>
                  <button
                    type="button"
                    onClick={onResetDefaults}
                    className="flex h-9 items-center gap-2 rounded-lg border border-line-strong bg-card px-4 text-xs font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
                  >
                    <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
                    Reset settings to defaults
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
