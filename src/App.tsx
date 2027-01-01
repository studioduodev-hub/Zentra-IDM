import { useEffect, useMemo, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  apiCheckForUpdates,
  apiCheckMissingFiles,
  apiClearStats,
  apiOpenExternalUrl,
  apiRefreshDownloadUrl,
  apiScanWithDefender,
  apiVerifyChecksum,
  apiEmptyTrash,
  apiGetAutostart,
  apiGetCpuUsage,
  apiGetDiskSpace,
  apiGetStats,
  apiListDownloads,
  apiLoadSettings,
  apiOpenFile,
  apiOpenFolder,
  apiPatchDownload,
  apiPauseAll,
  apiPauseDownload,
  apiRedownload,
  apiRemoveDownload,
  apiRestoreDownload,
  apiResumeDownload,
  apiSaveSettings,
  apiSetAutostart,
  apiSetTrayStatus,
  apiStartDownload,
  apiStartMediaDownload,
  apiTrashDownload,
  apiUpdateQueueOrder,
  detectBackendMode,
  subscribeEvents,
  type BackendMode,
} from "./utils/backend";
import {
  AlarmClock,
  AlertTriangle,
  ArrowDown,
  ArrowDownCircle,
  BarChart3,
  CalendarClock,
  CheckCheck,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileText,
  Film,
  Folder,
  Gamepad2,
  Gauge,
  Globe,
  Image as ImageIcon,
  Layers,
  ListStart,
  Lock,
  Minus,
  Music,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Square,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";
import { AddDownloadModal } from "./components/AddDownloadModal";
import { BrandLogo } from "./components/BrandLogo";
import { Checkbox } from "./components/Checkbox";
import { CpuArcWidget } from "./components/CpuArcWidget";
import {
  ConfirmActionModal,
  type ConfirmActionState,
} from "./components/ConfirmActionModal";
import {
  ConfirmPopupModal,
  type BridgeDownloadRequest,
  type ConfirmStartOptions,
} from "./components/ConfirmPopupModal";
import { DownloadCompleteModal } from "./components/DownloadCompleteModal";
import { CustomSelect } from "./components/Dropdown";
import { SegmentedProgressBar } from "./components/SegmentedProgressBar";
import { FileContextMenu } from "./components/FileContextMenu";
import { NotificationCenter } from "./components/NotificationCenter";
import { QueueView } from "./components/QueueView";
import { SettingsView, type SettingsSectionId } from "./components/SettingsView";
import { SiteBlockedModal } from "./components/SiteBlockedModal";
import { DEFAULT_SETTINGS, EMPTY_DISK_SPACE } from "./data/defaultSettings";
import type {
  ActiveView,
  AppSettings,
  DiskSpaceInfo,
  DownloadCategory,
  DownloadItem,
  DownloadStatsReport,
  NotificationKind,
  QueuePriority,
  SidebarFilter,
  StartDownloadPayload,
  ToastNotification,
} from "./types/download";
import {
  CATEGORY_LABELS,
  formatBytes,
  formatCompleteHeading,
  formatEta,
  formatShortLocation,
  formatSpeed,
  getProgressPercent,
  isPermissionBlockedError,
} from "./utils/format";
import {
  requestOsNotificationPermission,
  showOsNotification,
} from "./utils/osNotify";

const MONITOR_SAMPLES = 24;

const CATEGORY_META: Array<{
  key: DownloadCategory;
  label: string;
  icon: LucideIcon;
}> = [
  { key: "applications", label: "Applications", icon: Package },
  { key: "videos", label: "Videos", icon: Film },
  { key: "pictures", label: "Pictures", icon: ImageIcon },
  { key: "music", label: "Music", icon: Music },
  { key: "documents", label: "Documents", icon: FileText },
  { key: "games", label: "Games", icon: Gamepad2 },
  { key: "others", label: "Others", icon: Folder },
];

const getFileIcon = (category: DownloadCategory) => {
  switch (category) {
    case "applications":
      return Package;
    case "videos":
      return Film;
    case "pictures":
      return ImageIcon;
    case "music":
      return Music;
    case "documents":
      return FileText;
    case "games":
      return Gamepad2;
    default:
      return Folder;
  }
};

function formatDateLabel(raw: string): string {
  if (!raw || raw === "Today" || raw === "Yesterday" || raw === "Just now") return raw;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

type SortKey = "safeFilename" | "totalBytes" | "status" | "updatedAt";

export default function App() {
  const [backendMode, setBackendMode] = useState<BackendMode>("none");
  const isDesktop = backendMode !== "none";
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [diskSpace, setDiskSpace] = useState<DiskSpaceInfo>(EMPTY_DISK_SPACE);
  const [platformLabel, setPlatformLabel] = useState("Connecting backend…");

  const [activeView, setActiveView] = useState<ActiveView>("downloads");
  const [sidebarFilter, setSidebarFilter] = useState<SidebarFilter>("all");
  const [categoriesOpen, setCategoriesOpen] = useState(true);
  const [unfinishedOpen, setUnfinishedOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [detailId, setDetailId] = useState<string | null>(null);
  const [missingFileIds, setMissingFileIds] = useState<Set<string>>(new Set());
  const [detailsModalItemId, setDetailsModalItemId] = useState<string | null>(null);
  const [propertiesItemId, setPropertiesItemId] = useState<string | null>(null);
  const [checksumState, setChecksumState] = useState<{
    id: string;
    loading: boolean;
    hash?: string;
    expected: string;
    error?: string;
  } | null>(null);
  const [defenderState, setDefenderState] = useState<{
    id: string;
    loading: boolean;
    clean?: boolean;
    message?: string;
  } | null>(null);
  const [refreshUrlInput, setRefreshUrlInput] = useState("");
  const [refreshUrlOpen, setRefreshUrlOpen] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    item: DownloadItem;
    x: number;
    y: number;
  } | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>("general");
  const [stats, setStats] = useState<DownloadStatsReport | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<BridgeDownloadRequest | null>(null);
  const [confirmAction, setConfirmAction] = useState<ConfirmActionState | null>(null);
  const [blockedNoticeItem, setBlockedNoticeItem] = useState<DownloadItem | null>(null);
  const [completedBatch, setCompletedBatch] = useState<DownloadItem[]>([]);
  const [modalInitialUrl, setModalInitialUrl] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("updatedAt");
  const [sortAsc, setSortAsc] = useState(false);
  const [notifications, setNotifications] = useState<ToastNotification[]>([]);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const backendModeRef = useRef<BackendMode>("none");
  const [cpuPercent, setCpuPercent] = useState<number>(0);
  const [cpuCoreCount, setCpuCoreCount] = useState<number | undefined>(undefined);
  const [speedSamplesKbps, setSpeedSamplesKbps] = useState<number[]>(() =>
    Array(MONITOR_SAMPLES).fill(0)
  );
  const settingsLoadedRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const latestSpeedRef = useRef(0);
  const activeCountRef = useRef(0);
  const previewTickRef = useRef(0);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    backendModeRef.current = backendMode;
  }, [backendMode]);

  // Ask politely for OS notification permission on first user interaction
  // so completion pop-ups can appear outside the app window on Windows.
  useEffect(() => {
    const askOnce = () => {
      if (settingsRef.current.enableNotifications) {
        void requestOsNotificationPermission();
      }
    };
    window.addEventListener("pointerdown", askOnce, { once: true });
    return () => window.removeEventListener("pointerdown", askOnce);
  }, []);

  const dismissNotification = (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  const notify = (
    kind: NotificationKind,
    title: string,
    message?: string,
    force = false
  ) => {
    const s = settingsRef.current;
    if (!force) {
      if (!s.enableNotifications) return;
      if (kind === "started" && !s.notifyOnStart) return;
      if (kind === "completed" && !s.notifyOnComplete) return;
      if (kind === "paused" && !s.notifyOnPause) return;
      if (kind === "failed" && !s.notifyOnFail) return;
    }
    const id = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setNotifications((prev) => [...prev.slice(-3), { id, kind, title, message }]);
    const durationMs = Math.min(8, Math.max(2, s.notificationDurationSec)) * 1000;
    window.setTimeout(() => {
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    }, durationMs);
  };

  const showToast = (msg: string) => notify("info", msg);

  const openPanelWithActivity = (
    _action: "paused" | "resumed" | "stopped-all" | "removed" | "info",
    _title: string,
    _description: string,
    _items: string[],
    focusId?: string | null
  ) => {
    if (focusId !== undefined) setDetailId(focusId);
  };

  // Global keyboard shortcuts (Ctrl+B / Ctrl+K / Ctrl+N / Ctrl+, / F2)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        handleUpdateSettings({ sidebarOpen: !settings.sidebarOpen });
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setModalInitialUrl("");
        setAddModalOpen(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key === ",") {
        e.preventDefault();
        setSettingsOpen((prev) => !prev);
      } else if (e.key === "F2" && detailId) {
        e.preventDefault();
        setDetailsModalItemId(null);
        setPropertiesItemId(detailId);
      } else if (e.key === "Escape" && (propertiesItemId || detailsModalItemId)) {
        setPropertiesItemId(null);
        setDetailsModalItemId(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [settings.sidebarOpen, detailId, propertiesItemId, detailsModalItemId]);

  // Detect downloaded files that were deleted/moved outside Zentra (File Explorer)
  useEffect(() => {
    if (backendMode !== "tauri") return;
    let active = true;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      void apiCheckMissingFiles("tauri").then((ids) => {
        if (!active) return;
        setMissingFileIds((prev) => {
          if (prev.size === ids.length && ids.every((id) => prev.has(id))) {
            return prev;
          }
          return new Set(ids);
        });
      });
    };
    check();
    window.addEventListener("focus", check);
    const timer = window.setInterval(check, 8000);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
      window.clearInterval(timer);
    };
  }, [backendMode, downloads.length]);

  // Connect to REAL backend: Tauri 2 Rust engine OR local real Node.js engine (127.0.0.1:49322)
  useEffect(() => {
    let disposed = false;
    let unsub: (() => void) | null = null;
    let retryTimer: number | null = null;

    const connect = async () => {
      const detected = await detectBackendMode();
      if (disposed) return;

      setBackendMode(detected.mode);
      if (detected.mode === "none" || !detected.platform) {
        setPlatformLabel("Engine offline · Open Zentra app");
        setDownloads([]);
        try {
          const saved = window.localStorage.getItem("zentra_settings_v2");
          if (saved) setSettings((prev) => ({ ...prev, ...JSON.parse(saved) }));
        } catch {
          // ignore
        }
        // Auto-retry every 3s so users never have to refresh manually!
        retryTimer = window.setTimeout(connect, 3000);
        return;
      }

      if (retryTimer) {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }

      const info = detected.platform;
      const modeLabel = detected.mode === "tauri" ? "Desktop" : "Local Engine";
      setPlatformLabel(`${modeLabel} · ${info.os}/${info.arch} · v${info.appVersion}`);

      const savedJson = await apiLoadSettings(detected.mode).catch(() => null);
      if (!disposed) {
        let wantsStartup = DEFAULT_SETTINGS.startWithSystem;
        if (savedJson) {
          try {
            const parsed = JSON.parse(savedJson) as Partial<AppSettings>;
            wantsStartup =
              typeof parsed.startWithSystem === "boolean"
                ? parsed.startWithSystem
                : DEFAULT_SETTINGS.startWithSystem;
            const rawFolder = (parsed.defaultFolder || "").trim();
            const isAbsoluteFolder =
              /^[a-zA-Z]:[\\/]/.test(rawFolder) || rawFolder.startsWith("/");
            setSettings((prev) => ({
              ...prev,
              ...parsed,
              startWithSystem: wantsStartup,
              defaultFolder: isAbsoluteFolder
                ? rawFolder
                : info.defaultDownloadDir || prev.defaultFolder,
            }));
          } catch {
            // ignore
          }
        } else if (info.defaultDownloadDir) {
          setSettings((prev) => ({ ...prev, defaultFolder: info.defaultDownloadDir }));
        }
        // Trust Rust setup() + Windows Task Manager as the live source of truth
        // so disabling Zentra in Task Manager is reflected honestly in Settings.
        if (detected.mode === "tauri") {
          const osEnabled = await apiGetAutostart(detected.mode);
          if (osEnabled !== null && osEnabled !== wantsStartup && !disposed) {
            wantsStartup = osEnabled;
            setSettings((prev) => ({ ...prev, startWithSystem: osEnabled }));
          }
        }
        settingsLoadedRef.current = true;
      }

      const disk = await apiGetDiskSpace(detected.mode, info.defaultDownloadDir).catch(() => null);
      if (!disposed && disk) setDiskSpace(disk);

      const initialList = await apiListDownloads(detected.mode).catch(() => []);
      if (!disposed) setDownloads(initialList);

      unsub = await subscribeEvents(detected.mode, {
        onProgress: (p) => {
          setDownloads((prev) =>
            prev.map((item) =>
              item.id === p.id
                ? {
                    ...item,
                    downloadedBytes: p.downloadedBytes,
                    totalBytes: p.totalBytes ?? item.totalBytes,
                    speedBytesPerSec: p.speedBytesPerSec,
                    status: p.status,
                    segments: p.segments ?? item.segments,
                  }
                : item
            )
          );
        },
        onUpdated: (rec) => {
          setDownloads((prev) => {
            const existing = prev.find((x) => x.id === rec.id);
            if (existing && existing.status !== rec.status) {
              if (rec.status === "completed") {
                if (settingsRef.current.enableNotifications && settingsRef.current.notifyOnComplete) {
                  // In Tauri desktop mode, Rust opens the sleek standalone floating
                  // `"done"` popup window without lifting the giant main app window.
                  if (detected.mode !== "tauri") {
                    if (document.hidden || !document.hasFocus()) {
                      showOsNotification(
                        formatCompleteHeading(rec.category),
                        rec.safeFilename,
                        `zentra-done-${rec.id}`,
                        () =>
                          setCompletedBatch((cur) => [
                            rec,
                            ...cur.filter((i) => i.id !== rec.id),
                          ])
                      );
                    }
                    setCompletedBatch((cur) => [
                      rec,
                      ...cur.filter((i) => i.id !== rec.id),
                    ]);
                  }
                }
                if (settingsRef.current.autoOpenFolderOnComplete) {
                  apiOpenFolder(detected.mode, rec.destination).catch(() => {});
                }
              } else if (rec.status === "failed") {
                if (isPermissionBlockedError(rec.errorCode, rec.errorMessage)) {
                  setBlockedNoticeItem(rec);
                } else {
                  notify("failed", "Download failed", `${rec.safeFilename} · ${rec.errorCode ?? "Error"}`);
                }
              } else if (rec.status === "paused") {
                notify("paused", "Download paused", rec.safeFilename);
              }
            }
            if (!existing) return [rec, ...prev];
            return prev.map((x) => (x.id === rec.id ? rec : x));
          });
        },
        onBridgeRequest: (req) => {
          // In Tauri desktop mode, Rust opens the standalone floating `"popup"`
          // window outside the main app — never show a duplicate dialog inside main!
          if (detected.mode === "tauri") return;
          if (settingsRef.current.askEveryTime === false) {
            void handleConfirmBridgeStart(req, {
              editedFilename: req.filename,
              folder: settingsRef.current.defaultFolder,
              category: req.category,
              formatId: req.formatId || null,
              totalBytes: req.estimatedBytes,
            });
          } else {
            setConfirmRequest(req);
          }
        },
      });
    };

    connect();

    return () => {
      disposed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      if (unsub) unsub();
    };
  }, []);

  const handleUpdateSettings = (patch: Partial<AppSettings>) => {
    if (typeof patch.startWithSystem === "boolean" && backendMode === "tauri") {
      const targetEnabled = patch.startWithSystem;
      void apiSetAutostart(backendMode, targetEnabled)
        .then(async () => {
          const confirmed = await apiGetAutostart(backendMode);
          if (confirmed !== null && confirmed !== targetEnabled) {
            setSettings((prev) => ({ ...prev, startWithSystem: confirmed }));
            notify(
              "failed",
              "Startup setting not confirmed",
              "Windows did not apply the startup change."
            );
          }
        })
        .catch((err) => {
          setSettings((prev) => ({ ...prev, startWithSystem: !targetEnabled }));
          notify("failed", "Could not update startup setting", String(err));
        });
    }
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (backendMode !== "none" && settingsLoadedRef.current) {
        apiSaveSettings(backendMode, next as unknown as Record<string, unknown>).catch((err) =>
          notify("failed", "Could not save settings", String(err))
        );
      } else if (backendMode === "none") {
        try {
          window.localStorage.setItem("zentra_settings_v2", JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const handleResetSettings = () => {
    setSettings(DEFAULT_SETTINGS);
    if (backendMode !== "none" && settingsLoadedRef.current) {
      apiSaveSettings(
        backendMode,
        DEFAULT_SETTINGS as unknown as Record<string, unknown>
      ).catch(() => {});
    } else if (backendMode === "none") {
      try {
        window.localStorage.setItem("zentra_settings_v2", JSON.stringify(DEFAULT_SETTINGS));
      } catch {
        // ignore
      }
    }
    showToast("Settings reset to defaults");
  };

  const counts = useMemo(() => {
    const byCat: Record<string, number> = {};
    let all = 0;
    let active = 0;
    let queue = 0;
    let completed = 0;
    let failed = 0;
    let scheduled = 0;
    let trash = 0;
    let aggregateSpeed = 0;

    for (const d of downloads) {
      if (d.deletedAt) {
        trash += 1;
        continue;
      }
      all += 1;
      byCat[d.category] = (byCat[d.category] ?? 0) + 1;
      if (d.status === "downloading") {
        active += 1;
        aggregateSpeed += d.speedBytesPerSec;
      }
      if (d.status === "queued") queue += 1;
      if (d.status === "completed") completed += 1;
      if (d.status === "failed") failed += 1;
      if (d.status === "scheduled") scheduled += 1;
    }

    return {
      all,
      active,
      queue,
      completed,
      failed,
      scheduled,
      trash,
      byCat,
      aggregateSpeed,
    };
  }, [downloads]);

  useEffect(() => {
    latestSpeedRef.current = counts.aggregateSpeed / 1024;
    activeCountRef.current = counts.active;
  }, [counts.aggregateSpeed, counts.active]);

  // Keep Windows 11 System Tray icon & tooltip synced with live status (D4 / P5 / E5)
  useEffect(() => {
    if (backendMode !== "tauri") return;
    const pausedCount = downloads.filter((d) => d.status === "paused").length;
    if (counts.active > 0) {
      void apiSetTrayStatus(
        backendMode,
        "downloading",
        `Zentra — Downloading (${counts.active} active · ${formatSpeed(counts.aggregateSpeed)})`
      );
    } else if (counts.failed > 0) {
      void apiSetTrayStatus(backendMode, "error", `Zentra — ${counts.failed} download(s) need attention`);
    } else if (pausedCount > 0) {
      void apiSetTrayStatus(backendMode, "paused", `Zentra — ${pausedCount} download(s) paused`);
    } else {
      void apiSetTrayStatus(backendMode, "idle", "Zentra — Download Manager");
    }
  }, [backendMode, counts.active, counts.failed, counts.aggregateSpeed, downloads]);

  // Live 1s monitor sampling: real backend stats when connected, honest 0 when offline.
  useEffect(() => {
    const timer = window.setInterval(async () => {
      previewTickRef.current += 1;

      if (backendMode !== "none") {
        const speedKbps = latestSpeedRef.current;
        setSpeedSamplesKbps((prev) => [...prev.slice(1 - MONITOR_SAMPLES), speedKbps]);
        const info = await apiGetCpuUsage(backendMode).catch(() => null);
        if (info) {
          const clamped = Math.max(0, Math.min(100, info.usagePercent));
          setCpuPercent(clamped);
          setCpuCoreCount(info.coreCount);
        }
        return;
      }

      // Honest offline state: never invent fake KB/s speeds!
      setCpuPercent(0);
    }, 1000);

    return () => window.clearInterval(timer);
  }, [backendMode]);

  const filteredDownloads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = downloads.filter((d) => {
      if (sidebarFilter === "trash") {
        if (!d.deletedAt) return false;
      } else {
        if (d.deletedAt) return false;
        if (sidebarFilter === "unfinished" && d.status === "completed") return false;
        if (sidebarFilter === "active" && d.status !== "downloading") return false;
        if (sidebarFilter === "queue" && d.status !== "queued") return false;
        if (sidebarFilter === "completed" && d.status !== "completed") return false;
        if (sidebarFilter === "failed" && d.status !== "failed") return false;
        if (sidebarFilter === "scheduled" && d.status !== "scheduled") return false;
        if (sidebarFilter.startsWith("cat:")) {
          const cat = sidebarFilter.slice(4);
          if (d.category !== cat) return false;
        }
      }
      if (!q) return true;
      return (
        d.safeFilename.toLowerCase().includes(q) ||
        d.host.toLowerCase().includes(q) ||
        d.status.toLowerCase().includes(q) ||
        CATEGORY_LABELS[d.category].toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortKey === "safeFilename") cmp = a.safeFilename.localeCompare(b.safeFilename);
      else if (sortKey === "totalBytes") cmp = (a.totalBytes ?? 0) - (b.totalBytes ?? 0);
      else if (sortKey === "status") cmp = a.status.localeCompare(b.status);
      else cmp = a.updatedAt.localeCompare(b.updatedAt);
      return sortAsc ? cmp : -cmp;
    });
  }, [downloads, sidebarFilter, searchQuery, sortKey, sortAsc]);

  const activeDownloads = useMemo(
    () => downloads.filter((d) => d.status === "downloading"),
    [downloads]
  );

  const allVisibleSelected =
    filteredDownloads.length > 0 &&
    filteredDownloads.every((d) => selectedIds.has(d.id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) setSelectedIds(new Set());
    else setSelectedIds(new Set(filteredDownloads.map((d) => d.id)));
  };

  const toggleRowSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmBridgeStart = async (
    req: BridgeDownloadRequest,
    options: ConfirmStartOptions
  ) => {
    const mode = backendModeRef.current;
    const smartSort = settingsRef.current.autoCategorizeSubfolders;
    const paused = Boolean(options.startPaused);
    if (mode !== "none") {
      try {
        const record = req.isMedia
          ? await apiStartMediaDownload(mode, {
              url: req.url,
              filename: options.editedFilename,
              folder: options.folder,
              category: options.category,
              smartSort,
              startPaused: paused,
              formatId: options.formatId ?? (req.formatId || null),
              audioFormat: options.audioFormat ?? null,
              clipStart: options.clipStart ?? null,
              clipEnd: options.clipEnd ?? null,
              openWhenFinished: Boolean(options.openWhenFinished),
              totalBytes: options.totalBytes ?? req.estimatedBytes,
            })
          : await apiStartDownload(mode, {
              url: req.url,
              filename: options.editedFilename,
              folder: options.folder,
              category: options.category,
              startPaused: paused,
              smartSort,
              totalBytes: options.totalBytes ?? req.estimatedBytes,
              acceptsRanges: true,
              etag: null,
              lastModified: null,
              contentType: null,
            });

        setDownloads((prev) => [record, ...prev.filter((x) => x.id !== record.id)]);
        openPanelWithActivity(
          paused ? "paused" : "resumed",
          paused ? "Saved as paused" : "Download started",
          `${req.qualityLabel} · ${formatShortLocation(record.category, smartSort)}`,
          [record.safeFilename],
          record.id
        );
        notify(
          paused ? "paused" : "started",
          paused ? "Saved as paused" : "Download started",
          record.safeFilename
        );
      } catch (err) {
        notify("failed", "Could not start download", String(err));
      }
      return;
    }

    notify(
      "failed",
      "Engine offline",
      `Open the Zentra app first to download ${options.editedFilename}.`
    );
  };

  const handleConfirmAdd = async (payload: StartDownloadPayload, _host: string) => {
    if (backendMode !== "none") {
      try {
        const record = await apiStartDownload(backendMode, payload);
        setDownloads((prev) => [record, ...prev.filter((x) => x.id !== record.id)]);
        const isSched = record.status === "scheduled" && Boolean(record.scheduledAt);
        openPanelWithActivity(
          payload.startPaused ? "paused" : isSched ? "info" : "resumed",
          payload.startPaused
            ? "Added as paused"
            : isSched
              ? "Download scheduled"
              : "Download started",
          isSched
            ? `Will start automatically on ${new Date(record.scheduledAt!).toLocaleString()}`
            : `Saving to ${formatShortLocation(record.category, payload.smartSort)}`,
          [record.safeFilename],
          record.id
        );
        notify(
          payload.startPaused ? "paused" : isSched ? "info" : "started",
          payload.startPaused
            ? "Saved as paused"
            : isSched
              ? "Scheduled for later"
              : "Download started",
          record.safeFilename
        );
      } catch (err) {
        showToast(`Failed to start download: ${String(err)}`);
      }
      return;
    }

    notify(
      "failed",
      "Engine offline",
      "Open the Zentra app first so Zentra can start real downloads."
    );
  };

  const pauseIds = async (ids: string[]) => {
    if (ids.length === 0) {
      openPanelWithActivity(
        "info",
        "No download selected",
        "Select one or more rows using the checkboxes to pause them.",
        []
      );
      return;
    }
    const names = downloads
      .filter((d) => ids.includes(d.id))
      .map((d) => d.safeFilename);
    if (backendMode !== "none") {
      for (const id of ids) {
        await apiPauseDownload(backendMode, id).catch((err) =>
          showToast(`Pause error: ${String(err)}`)
        );
      }
    } else {
      const set = new Set(ids);
      setDownloads((prev) =>
        prev.map((item) =>
          set.has(item.id) && item.status !== "completed"
            ? { ...item, status: "paused", speedBytesPerSec: 0, updatedAt: "Just now" }
            : item
        )
      );
    }
    openPanelWithActivity(
      "paused",
      ids.length === 1 ? "Download paused" : `Paused ${ids.length} downloads`,
      "Partial state is preserved safely for resuming.",
      names,
      ids.length === 1 ? ids[0] : null
    );
    notify(
      "paused",
      ids.length === 1 ? "Download paused" : `Paused ${ids.length} downloads`,
      names[0]
    );
  };

  const resumeIds = async (ids: string[]) => {
    if (ids.length === 0) {
      openPanelWithActivity(
        "info",
        "No download selected",
        "Select one or more paused or queued rows to resume them.",
        []
      );
      return;
    }
    const names = downloads
      .filter((d) => ids.includes(d.id))
      .map((d) => d.safeFilename);
    if (backendMode !== "none") {
      for (const id of ids) {
        await apiResumeDownload(backendMode, id).catch((err) =>
          showToast(`Resume error: ${String(err)}`)
        );
      }
    } else {
      const set = new Set(ids);
      setDownloads((prev) =>
        prev.map((item) =>
          set.has(item.id) && item.status !== "completed"
            ? {
                ...item,
                status: "downloading",
                speedBytesPerSec: item.speedBytesPerSec || 48 * 1024,
                updatedAt: "Just now",
              }
            : item
        )
      );
    }
    openPanelWithActivity(
      "resumed",
      ids.length === 1 ? "Download resumed" : `Resumed ${ids.length} downloads`,
      "Resuming transfer with range and validator checks.",
      names,
      ids.length === 1 ? ids[0] : null
    );
    notify(
      "started",
      ids.length === 1 ? "Download resumed" : `Resumed ${ids.length} downloads`,
      names[0]
    );
  };

  const handleStartAll = async () => {
    const resumableIds = downloads
      .filter((d) => d.status === "paused" || d.status === "queued" || d.status === "failed")
      .map((d) => d.id);
    if (resumableIds.length === 0) {
      openPanelWithActivity(
        "info",
        "Nothing to resume",
        "All downloads are already running or completed.",
        [],
        null
      );
      return;
    }
    await resumeIds(resumableIds);
  };

  const handleStopAll = async () => {
    const activeItems = downloads.filter((d) => d.status === "downloading");
    const activeNames = activeItems.map((d) => d.safeFilename);
    if (activeItems.length === 0) {
      openPanelWithActivity(
        "stopped-all",
        "Nothing running",
        "There are currently no active downloads to pause.",
        [],
        null
      );
      return;
    }

    if (backendMode !== "none") {
      try {
        await apiPauseAll(backendMode);
      } catch (err) {
        showToast(`Stop all error: ${String(err)}`);
      }
    } else {
      const set = new Set(activeItems.map((d) => d.id));
      setDownloads((prev) =>
        prev.map((item) =>
          set.has(item.id)
            ? { ...item, status: "paused", speedBytesPerSec: 0, updatedAt: "Just now" }
            : item
        )
      );
    }

    openPanelWithActivity(
      "stopped-all",
      `Stopped ${activeItems.length} active download(s)`,
      "All active transfers were paused safely and kept in your list.",
      activeNames,
      null
    );
  };

  const executeRemoveIds = async (ids: string[], deleteFiles = false) => {
    const removedNames = downloads
      .filter((d) => ids.includes(d.id))
      .map((d) => d.safeFilename);
    const removedIds = new Set<string>();
    if (backendMode !== "none") {
      for (const id of ids) {
        try {
          await apiRemoveDownload(backendMode, id, deleteFiles);
          removedIds.add(id);
        } catch (err) {
          showToast(`Delete error: ${String(err)}`);
        }
      }
    } else {
      for (const id of ids) removedIds.add(id);
    }
    if (removedIds.size === 0) return;
    const set = removedIds;
    setDownloads((prev) => prev.filter((d) => !set.has(d.id)));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of removedIds) next.delete(id);
      return next;
    });
    const nextFocus = detailId && set.has(detailId) ? null : detailId;
    openPanelWithActivity(
      "removed",
      deleteFiles
        ? `Deleted ${removedIds.size} item(s) + files`
        : `Removed ${removedIds.size} item(s)`,
      deleteFiles
        ? "History entries and files on disk were removed."
        : "History records were deleted. Completed files remain untouched on disk.",
      removedNames,
      nextFocus
    );
  };

  const executeTrashIds = async (ids: string[], deleteFiles = false) => {
    const nowIso = new Date().toISOString();
    if (backendMode !== "none") {
      for (const id of ids) {
        await apiTrashDownload(backendMode, id, deleteFiles).catch((err) =>
          showToast(`Trash error: ${String(err)}`)
        );
      }
    }
    const set = new Set(ids);
    setDownloads((prev) =>
      prev.map((d) =>
        set.has(d.id)
          ? {
              ...d,
              deletedAt: nowIso,
              status: d.status === "downloading" ? "paused" : d.status,
              speedBytesPerSec: 0,
            }
          : d
      )
    );
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    notify(
      "info",
      ids.length === 1 ? "Moved to Trash" : `Moved ${ids.length} items to Trash`,
      deleteFiles ? "Files were also deleted from disk." : "You can restore links anytime from Trash."
    );
  };

  const handleRestoreIds = async (ids: string[]) => {
    if (ids.length === 0) return;
    if (backendMode !== "none") {
      for (const id of ids) {
        await apiRestoreDownload(backendMode, id).catch((err) =>
          showToast(`Restore error: ${String(err)}`)
        );
      }
    }
    const set = new Set(ids);
    setDownloads((prev) =>
      prev.map((d) => (set.has(d.id) ? { ...d, deletedAt: null } : d))
    );
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.delete(id);
      return next;
    });
    notify(
      "info",
      ids.length === 1 ? "Restored from Trash" : `Restored ${ids.length} items`
    );
  };

  const handleEmptyTrash = () => {
    if (counts.trash === 0) return;
    setConfirmAction({
      title: "Empty Trash?",
      description: `Permanently delete ${counts.trash} item(s) from Trash. This cannot be undone.`,
      confirmLabel: "Empty trash",
      tone: "danger",
      checkboxLabel: "Also delete the downloaded files from disk",
      onConfirm: async (deleteFiles) => {
        if (backendMode !== "none") {
          await apiEmptyTrash(backendMode, Boolean(deleteFiles)).catch((err) =>
            showToast(`Empty trash error: ${String(err)}`)
          );
        }
        setDownloads((prev) => prev.filter((d) => !d.deletedAt));
        setSelectedIds(new Set());
        notify("info", "Trash emptied");
      },
    });
  };

  const handleRemoveIds = (ids: string[], deleteFiles = false) => {
    if (ids.length === 0) {
      openPanelWithActivity(
        "info",
        "Nothing selected",
        "Check one or more items first to remove them from history.",
        []
      );
      return;
    }
    const targetNames = downloads
      .filter((d) => ids.includes(d.id))
      .map((d) => d.safeFilename);

    // Inside Trash → delete permanently
    if (sidebarFilter === "trash") {
      setConfirmAction({
        title:
          ids.length === 1
            ? "Delete permanently?"
            : `Delete ${ids.length} items permanently?`,
        description:
          "This permanently removes the selected entries from Trash. This action cannot be undone.",
        confirmLabel: "Delete",
        tone: "danger",
        items: targetNames,
        checkboxLabel: "Also delete the downloaded files from disk",
        defaultChecked: deleteFiles,
        onConfirm: (checked) => executeRemoveIds(ids, Boolean(checked)),
      });
      return;
    }

    // "Delete with files..." bypasses Trash and deletes permanently immediately.
    if (deleteFiles) {
      setConfirmAction({
        title:
          ids.length === 1
            ? "Delete file permanently?"
            : `Delete ${ids.length} files permanently?`,
        description:
          "This permanently removes the entry and deletes the file(s) from disk. It will NOT go to Trash and cannot be undone.",
        confirmLabel: "Delete permanently",
        tone: "danger",
        items: targetNames,
        onConfirm: () => executeRemoveIds(ids, true),
      });
      return;
    }

    // Normal "Delete" → soft-delete to Trash so links can be restored anytime.
    if (settings.confirmBeforeDelete) {
      setConfirmAction({
        title:
          ids.length === 1
            ? "Move to trash?"
            : `Move ${ids.length} items to trash?`,
        description:
          "You can restore deleted download links anytime from the Trash folder.",
        confirmLabel: "Move to trash",
        tone: "warning",
        items: targetNames,
        onConfirm: () => executeTrashIds(ids, false),
      });
      return;
    }

    void executeTrashIds(ids, false);
  };

  const handleOpenFile = async (item: DownloadItem) => {
    if (backendMode === "none") {
      showToast("Open the Zentra app to open files on disk.");
      return;
    }
    try {
      await apiOpenFile(backendMode, item.destination);
    } catch (err) {
      if (backendMode === "tauri") {
        void apiCheckMissingFiles("tauri").then((ids) =>
          setMissingFileIds(new Set(ids))
        );
      }
      notify("failed", "File missing on disk", "Use Download again to restore it.");
    }
  };

  const handleExportQueue = () => {
    const payload = {
      app: "zentra-idm",
      version: "0.3.0",
      exportedAt: new Date().toISOString(),
      items: downloads
        .filter((d) => !d.deletedAt)
        .map((d) => ({
          url: d.url,
          filename: d.safeFilename,
          category: d.category,
          status: d.status,
        })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `zentra-queue-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`Exported ${payload.items.length} links to JSON`);
  };

  const handleImportQueue = async (file: File) => {
    if (backendMode === "none") {
      showToast("Open the Zentra app to import queues.");
      return;
    }
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        items?: Array<{ url?: string; filename?: string; category?: DownloadCategory }>;
      };
      const rows = Array.isArray(parsed.items) ? parsed.items : [];
      if (rows.length === 0) {
        showToast("No download links found in backup file.");
        return;
      }
      const existing = new Set(downloads.map((d) => d.url));
      let added = 0;
      for (const row of rows.slice(0, 100)) {
        const u = (row.url || "").trim();
        if (!/^https?:\/\//i.test(u) || existing.has(u)) continue;
        existing.add(u);
        await apiStartDownload(backendMode, {
          url: u,
          filename: (row.filename || "download").trim(),
          folder: settings.defaultFolder,
          category: row.category || "others",
          startPaused: true,
          smartSort: settings.autoCategorizeSubfolders,
          totalBytes: null,
          acceptsRanges: false,
        }).catch(() => null);
        added += 1;
      }
      showToast(
        added > 0
          ? `Imported ${added} link(s) as paused`
          : "All links from backup are already in Zentra"
      );
    } catch {
      showToast("Invalid queue backup JSON file.");
    }
  };

  const handleRedownload = async (id: string) => {
    if (backendMode === "none") {
      showToast("Open the Zentra app to download again.");
      return;
    }
    try {
      await apiRedownload(backendMode, id);
      notify("started", "Re-downloading", downloads.find((d) => d.id === id)?.safeFilename);
    } catch (err) {
      notify("failed", "Re-download failed", String(err));
    }
  };

  const handleCopyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied to clipboard");
    } catch {
      showToast("Could not copy link");
    }
  };

  const handleClearCompleted = async () => {
    const completedIds = downloads
      .filter((d) => d.status === "completed")
      .map((d) => d.id);
    if (completedIds.length === 0) {
      showToast("No completed entries to clear");
      return;
    }
    await handleRemoveIds(completedIds);
  };

  const handleExportDiagnostics = () => {
    const report = {
      app: "Zentra",
      version: "0.2.0",
      mode: isDesktop ? "live" : "offline",
      exportedAt: new Date().toISOString(),
      counts: {
        total: counts.all,
        active: counts.active,
        queued: counts.queue,
        completed: counts.completed,
        failed: counts.failed,
        scheduled: counts.scheduled,
      },
      settings: {
        maxConcurrentDownloads: settings.maxConcurrentDownloads,
        connectionsPerDownload: settings.connectionsPerDownload,
        globalSpeedLimitKbps: settings.globalSpeedLimitKbps,
        conflictBehavior: settings.conflictBehavior,
        rowDensity: settings.rowDensity,
        sidebarWidget: settings.sidebarWidget,
        reduceMotion: settings.reduceMotion,
      },
    };

    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "zentra-diagnostics.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast("Exported redacted diagnostics JSON");
  };

  const handleOpenFolder = async (path: string) => {
    if (backendMode === "none") return;
    try {
      await apiOpenFolder(backendMode, path);
    } catch (err) {
      showToast(`Could not open folder: ${String(err)}`);
    }
  };

  const buildStatsFromDownloads = (items: DownloadItem[]): DownloadStatsReport => {
    const now = new Date();
    const todayKey = now.toISOString().slice(0, 10);
    const weekCutoff = now.getTime() - 7 * 86400_000;
    const monthCutoff = now.getTime() - 30 * 86400_000;

    const dailyMap = new Map<string, { bytes: number; files: number }>();
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now.getTime() - i * 86400_000).toISOString().slice(0, 10);
      dailyMap.set(d, { bytes: 0, files: 0 });
    }

    const hostMap = new Map<string, { bytes: number; files: number }>();
    const catMap = new Map<string, { bytes: number; files: number }>();

    let todayBytes = 0;
    let todayFiles = 0;
    let weekBytes = 0;
    let weekFiles = 0;
    let monthBytes = 0;
    let monthFiles = 0;
    let allTimeBytes = 0;
    let allTimeFiles = 0;

    const completedItems = items.filter((d) => d.status === "completed");
    for (const d of completedItems) {
      const bytes = d.totalBytes ?? d.downloadedBytes ?? 0;
      const ts = new Date(d.updatedAt || d.createdAt);
      const ms = Number.isNaN(ts.getTime()) ? now.getTime() : ts.getTime();
      const dayKey = new Date(ms).toISOString().slice(0, 10);

      allTimeBytes += bytes;
      allTimeFiles += 1;
      if (dayKey === todayKey) {
        todayBytes += bytes;
        todayFiles += 1;
      }
      if (ms >= weekCutoff) {
        weekBytes += bytes;
        weekFiles += 1;
      }
      if (ms >= monthCutoff) {
        monthBytes += bytes;
        monthFiles += 1;
      }
      const dm = dailyMap.get(dayKey);
      if (dm) {
        dm.bytes += bytes;
        dm.files += 1;
      }
      const h = d.host || "unknown";
      const hm = hostMap.get(h) || { bytes: 0, files: 0 };
      hm.bytes += bytes;
      hm.files += 1;
      hostMap.set(h, hm);

      const cm = catMap.get(d.category) || { bytes: 0, files: 0 };
      cm.bytes += bytes;
      cm.files += 1;
      catMap.set(d.category, cm);
    }

    return {
      todayBytes,
      todayFiles,
      weekBytes,
      weekFiles,
      monthBytes,
      monthFiles,
      allTimeBytes,
      allTimeFiles,
      daily30: Array.from(dailyMap.entries()).map(([date, v]) => ({
        date,
        bytes: v.bytes,
        files: v.files,
      })),
      topSites: Array.from(hostMap.entries())
        .map(([host, v]) => ({ host, bytes: v.bytes, files: v.files }))
        .sort((a, b) => b.bytes - a.bytes)
        .slice(0, 8),
      byCategory: Array.from(catMap.entries())
        .map(([category, v]) => ({ category, bytes: v.bytes, files: v.files }))
        .sort((a, b) => b.bytes - a.bytes),
      recentHistory: completedItems
        .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
        .slice(0, 25)
        .map((d) => ({
          id: d.id,
          filename: d.safeFilename,
          host: d.host,
          category: d.category,
          bytes: d.totalBytes ?? d.downloadedBytes ?? 0,
          completedAt: d.updatedAt || d.createdAt,
        })),
    };
  };

  const refreshStats = async () => {
    setStatsLoading(true);
    try {
      if (backendMode === "local-server") {
        const report = await apiGetStats(backendMode);
        if (report) {
          setStats(report);
          return;
        }
      }
      if (backendMode === "tauri") {
        const latest = await apiListDownloads(backendMode).catch(() => downloads);
        setStats(buildStatsFromDownloads(latest));
      }
    } finally {
      setStatsLoading(false);
    }
  };

  useEffect(() => {
    if (settingsOpen && backendMode !== "none") {
      void refreshStats();
    }
  }, [settingsOpen, backendMode, downloads.length]);

  const handleRequestResetStats = () => {
    setConfirmAction({
      title: "Reset download statistics?",
      description:
        "This clears your saved history totals and charts. Downloaded files on disk are not deleted.",
      confirmLabel: "Reset stats",
      tone: "warning",
      onConfirm: async () => {
        const updated = await apiClearStats(backendMode);
        if (updated) setStats(updated);
        notify("info", "Statistics reset");
      },
    });
  };

  const openSettings = (section: SettingsSectionId = "general") => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };

  const handleOpenAddModal = (prefill = "") => {
    setModalInitialUrl(prefill);
    setAddModalOpen(true);
  };

  const handleSort = (key: SortKey) => {
    if (sortKey === key) setSortAsc((prev) => !prev);
    else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const handleQueueMove = (id: string, direction: "up" | "down") => {
    setDownloads((prev) => {
      const ordered = [...prev].sort(
        (a, b) => (a.queuePosition ?? 999) - (b.queuePosition ?? 999)
      );
      const idx = ordered.findIndex((x) => x.id === id);
      if (idx === -1) return prev;
      const swapWith = direction === "up" ? idx - 1 : idx + 1;
      if (swapWith < 0 || swapWith >= ordered.length) return prev;
      const tmp = ordered[idx];
      ordered[idx] = ordered[swapWith];
      ordered[swapWith] = tmp;
      const updated = ordered.map((item, i) => ({ ...item, queuePosition: i + 1 }));
      if (backendMode !== "none") {
        apiUpdateQueueOrder(backendMode, updated.map((u) => u.id)).catch(() => {});
      }
      return updated;
    });
  };

  const handlePriorityChange = (id: string, priority: QueuePriority) => {
    setDownloads((prev) =>
      prev.map((item) => (item.id === id ? { ...item, priority } : item))
    );
    if (backendMode !== "none") {
      apiPatchDownload(backendMode, id, { priority }).catch(() => {});
    }
  };

  const handleCategoryChange = (id: string, category: DownloadCategory) => {
    setDownloads((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, category, updatedAt: new Date().toISOString() } : item
      )
    );
    showToast(`Moved to ${CATEGORY_LABELS[category]}`);
    if (backendMode !== "none") {
      apiPatchDownload(backendMode, id, { category }).catch((err) => {
        showToast(`Could not move category: ${String(err)}`);
      });
    }
  };

  const selectSidebarFilter = (filter: SidebarFilter) => {
    setSidebarFilter(filter);
    setActiveView("downloads");
  };

  const expanded = settings.sidebarOpen;

  const navBtnClass = (active: boolean) =>
    `flex h-9 items-center rounded-xl transition-colors ${
      expanded ? "w-full justify-between px-2.5 text-[13px]" : "mx-auto w-10 justify-center"
    } ${
      active
        ? "bg-raised text-ink shadow-active"
        : "text-ink-2 hover:bg-raised/60 hover:text-ink"
    }`;

  const toolbarTargets =
    selectedIds.size > 0 ? Array.from(selectedIds) : detailId ? [detailId] : [];
  const resumableTargets = toolbarTargets.filter((id) => {
    const it = downloads.find((d) => d.id === id);
    return it && it.status !== "completed" && it.status !== "downloading";
  });
  const pausableTargets = toolbarTargets.filter((id) => {
    const it = downloads.find((d) => d.id === id);
    return it && it.status === "downloading";
  });
  const hasAnyResumable = downloads.some(
    (d) => d.status === "paused" || d.status === "queued" || d.status === "failed"
  );
  const rowHeightClass = settings.rowDensity === "compact" ? "h-11" : "h-14";

  const PRIMARY_NAV: Array<{
    filter: SidebarFilter;
    label: string;
    icon: LucideIcon;
    count: number;
    countTone?: string;
  }> = [
    { filter: "all", label: "All Downloads", icon: ArrowDownCircle, count: counts.all },
    {
      filter: "active",
      label: "Active",
      icon: Play,
      count: counts.active,
      countTone: "text-accent-ink",
    },
    { filter: "queue", label: "Queue", icon: Layers, count: counts.queue },
    { filter: "completed", label: "Complete", icon: CheckCircle2, count: counts.completed },
    {
      filter: "failed",
      label: "Failed",
      icon: AlertTriangle,
      count: counts.failed,
      countTone: "text-semantic-danger",
    },
    { filter: "scheduled", label: "Schedules", icon: CalendarClock, count: counts.scheduled },
  ];

  return (
    <div
      className={`flex h-screen w-screen gap-2.5 overflow-hidden bg-canvas p-2.5 text-ink transition-colors duration-200 ${
        settings.reduceMotion ? "reduce-motion" : ""
      }`}
    >
      {/* 1. LEFT SIDEBAR — Independent floating rounded card (icon-only when collapsed, never hidden!) */}
      <aside
        aria-label="Sidebar navigation"
        className={`flex h-full shrink-0 flex-col justify-between overflow-hidden rounded-2xl border border-line bg-sidebar shadow-panel transition-[width,background-color,border-color] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
          expanded ? "w-[238px]" : "w-[64px]"
        }`}
      >
        {/* Top brand + toggle (draggable window area aligned on 44px line) */}
        <div
          data-tauri-drag-region
          className={`flex h-11 shrink-0 items-center border-b border-line ${
            expanded ? "justify-between px-3" : "justify-center px-2"
          }`}
        >
          <div className="flex items-center gap-2 overflow-hidden">
            <BrandLogo size={24} />
            {expanded && (
              <div className="min-w-0 leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[14px] font-medium tracking-[-0.01em] text-ink">
                    Zentra
                  </span>
                </div>
                <div className="truncate font-mono text-[9.5px] text-ink-3">
                  {isDesktop
                    ? backendMode === "tauri"
                      ? "v0.3 Free · Live"
                      : "Local engine"
                    : "Engine offline"}
                </div>
              </div>
            )}
          </div>

          {expanded && (
            <button
              type="button"
              onClick={() => handleUpdateSettings({ sidebarOpen: false })}
              title="Compact icon sidebar (Ctrl+B)"
              aria-label="Compact icon sidebar"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-raised hover:text-ink"
            >
              <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} />
            </button>
          )}
        </div>

        {/* Navigation tree (All Downloads / Unfinished / Finished) */}
        <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
          {!expanded ? (
            <>
              <button
                type="button"
                onClick={() => handleUpdateSettings({ sidebarOpen: true })}
                title="Expand sidebar (Ctrl+B)"
                aria-label="Expand sidebar"
                className="mx-auto mb-2 flex h-9 w-10 items-center justify-center rounded-xl text-accent-ink transition-colors hover:bg-raised"
              >
                <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} />
              </button>
              <div className="space-y-1">
                {PRIMARY_NAV.map(({ filter, label, icon: Icon }) => {
                  const isActive = activeView === "downloads" && sidebarFilter === filter;
                  return (
                    <button
                      key={filter}
                      type="button"
                      title={label}
                      onClick={() => selectSidebarFilter(filter)}
                      className={navBtnClass(isActive)}
                    >
                      <Icon
                        className={`h-[17px] w-[17px] shrink-0 ${
                          isActive ? "text-accent" : "text-ink-3"
                        }`}
                        strokeWidth={1.6}
                      />
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-1">
              {/* All Downloads + nested categories */}
              <div>
                <div
                  className={`flex h-9 w-full items-center justify-between rounded-xl px-2.5 text-[13px] transition-colors ${
                    activeView === "downloads" && sidebarFilter === "all"
                      ? "bg-raised text-ink shadow-active"
                      : "text-ink-2 hover:bg-raised/60 hover:text-ink"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectSidebarFilter("all")}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <ArrowDownCircle
                      className={`h-[16px] w-[16px] shrink-0 ${
                        activeView === "downloads" && sidebarFilter === "all"
                          ? "text-accent"
                          : "text-ink-3"
                      }`}
                      strokeWidth={1.6}
                    />
                    <span className="truncate font-medium">All Downloads</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-[11px] tabular-nums text-ink-3">
                      {counts.all}
                    </span>
                    <button
                      type="button"
                      onClick={() => setCategoriesOpen((o) => !o)}
                      aria-label="Toggle categories"
                      className="rounded p-0.5 text-ink-3 hover:text-ink"
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          categoriesOpen ? "rotate-0" : "-rotate-90"
                        }`}
                        strokeWidth={1.6}
                      />
                    </button>
                  </div>
                </div>

                <div className="accordion-content" data-open={categoriesOpen}>
                  <div className="accordion-inner">
                    <div className="mt-0.5 space-y-0.5 pl-4">
                      {CATEGORY_META.map(({ key, label, icon: Icon }) => {
                        const isActive =
                          activeView === "downloads" && sidebarFilter === `cat:${key}`;
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() => selectSidebarFilter(`cat:${key}`)}
                            className={`flex h-7 w-full items-center justify-between rounded-lg px-2.5 text-left text-[12px] transition-colors ${
                              isActive
                                ? "bg-raised text-ink"
                                : "text-ink-2 hover:bg-raised/50 hover:text-ink"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Icon className="h-3.5 w-3.5 shrink-0 text-ink-3" strokeWidth={1.5} />
                              <span>{label}</span>
                            </span>
                            <span className="font-mono text-[11px] tabular-nums text-ink-3">
                              {counts.byCat[key] ?? 0}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Unfinished + nested Active / Queue / Schedules / Failed */}
              <div className="pt-1">
                <div
                  className={`flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[12.5px] transition-colors ${
                    activeView === "downloads" && sidebarFilter === "unfinished"
                      ? "bg-raised text-ink shadow-active"
                      : "text-ink-2 hover:bg-raised/60 hover:text-ink"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => selectSidebarFilter("unfinished")}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Clock
                      className={`h-[16px] w-[16px] shrink-0 ${
                        activeView === "downloads" && sidebarFilter === "unfinished"
                          ? "text-accent"
                          : "text-ink-3"
                      }`}
                      strokeWidth={1.6}
                    />
                    <span className="truncate font-medium">Unfinished</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <span className="font-mono text-[11px] tabular-nums text-ink-3">
                      {counts.all - counts.completed}
                    </span>
                    <button
                      type="button"
                      onClick={() => setUnfinishedOpen((o) => !o)}
                      aria-label="Toggle unfinished"
                      className="rounded p-0.5 text-ink-3 hover:text-ink"
                    >
                      <ChevronDown
                        className={`h-3.5 w-3.5 transition-transform duration-200 ${
                          unfinishedOpen ? "rotate-0" : "-rotate-90"
                        }`}
                        strokeWidth={1.6}
                      />
                    </button>
                  </div>
                </div>

                <div className="accordion-content" data-open={unfinishedOpen}>
                  <div className="accordion-inner">
                    <div className="mt-0.5 space-y-0.5 pl-4">
                      {PRIMARY_NAV.filter((n) =>
                        ["active", "queue", "scheduled", "failed"].includes(n.filter)
                      ).map(({ filter, label, icon: Icon, count, countTone }) => {
                        const isActive = activeView === "downloads" && sidebarFilter === filter;
                        return (
                          <button
                            key={filter}
                            type="button"
                            onClick={() => selectSidebarFilter(filter)}
                            className={`flex h-7 w-full items-center justify-between rounded-lg px-2.5 text-left text-[12px] transition-colors ${
                              isActive
                                ? "bg-raised text-ink"
                                : "text-ink-2 hover:bg-raised/50 hover:text-ink"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <Icon
                                className={`h-3.5 w-3.5 shrink-0 ${
                                  isActive ? "text-accent" : "text-ink-3"
                                }`}
                                strokeWidth={1.5}
                              />
                              <span>{label}</span>
                            </span>
                            <span
                              className={`font-mono text-[11px] tabular-nums ${
                                countTone ?? "text-ink-3"
                              }`}
                            >
                              {count}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {/* Finished */}
              <button
                type="button"
                onClick={() => selectSidebarFilter("completed")}
                className={`flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[12.5px] transition-colors ${
                  activeView === "downloads" && sidebarFilter === "completed"
                    ? "bg-raised text-ink shadow-active"
                    : "text-ink-2 hover:bg-raised/60 hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`h-[15px] w-[15px] shrink-0 ${
                      activeView === "downloads" && sidebarFilter === "completed"
                        ? "text-accent"
                        : "text-ink-3"
                    }`}
                    strokeWidth={1.6}
                  />
                  <span className="font-medium">Finished</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-ink-3">
                  {counts.completed}
                </span>
              </button>

              {/* Trash (soft-delete + restore links) */}
              <button
                type="button"
                onClick={() => selectSidebarFilter("trash")}
                className={`flex h-8 w-full items-center justify-between rounded-xl px-2.5 text-[12.5px] transition-colors ${
                  activeView === "downloads" && sidebarFilter === "trash"
                    ? "bg-raised text-ink shadow-active"
                    : "text-ink-2 hover:bg-raised/60 hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Trash2
                    className={`h-[15px] w-[15px] shrink-0 ${
                      activeView === "downloads" && sidebarFilter === "trash"
                        ? "text-semantic-danger"
                        : "text-ink-3"
                    }`}
                    strokeWidth={1.6}
                  />
                  <span className="font-medium">Trash</span>
                </span>
                <span className="font-mono text-[11px] tabular-nums text-ink-3">
                  {counts.trash}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Bottom CPU runtime health arc gauge + Settings */}
        <div className="shrink-0 space-y-2 border-t border-line p-2.5">
          {expanded && (
            <CpuArcWidget
              cpuPercent={cpuPercent}
              coreCount={cpuCoreCount}
              isLive={isDesktop}
            />
          )}
          <button
            type="button"
            title="Settings (Ctrl+,)"
            onClick={() => setSettingsOpen(true)}
            className={navBtnClass(settingsOpen)}
          >
            <span className="flex items-center gap-2.5">
              <Settings
                className={`h-[17px] w-[17px] shrink-0 ${
                  settingsOpen ? "text-accent" : "text-ink-3"
                }`}
                strokeWidth={1.6}
              />
              {expanded && <span>Settings</span>}
            </span>
          </button>
        </div>
      </aside>

      {/* 2. CENTER COLUMN — Independent Top Bar card + Independent Main Content card */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
        {/* Unified compact top action bar (44px Prism-style + draggable title bar) */}
        <header
          data-tauri-drag-region
          className="anim-shell flex h-11 shrink-0 items-center justify-between gap-2 overflow-x-auto rounded-2xl border border-line bg-sidebar px-2.5 shadow-bar transition-colors duration-200"
        >
          <div className="flex shrink-0 items-center gap-0.5">
            {/* Primary + Add URL button */}
            <button
              type="button"
              onClick={() => handleOpenAddModal()}
              title="Add URL (Ctrl+N)"
              className="zf-press mr-1.5 flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-3 text-xs font-medium text-accent-fg hover:bg-accent-hover"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2.25} />
              <span className="whitespace-nowrap">Add URL</span>
            </button>

            {/* Playback controls — compact h-8 baseline */}
            <button
              type="button"
              onClick={() => resumeIds(resumableTargets)}
              disabled={resumableTargets.length === 0}
              title="Resume selected"
              aria-label="Resume selected"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Play className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => pauseIds(pausableTargets)}
              disabled={pausableTargets.length === 0}
              title="Pause selected"
              aria-label="Pause selected"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Pause className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={handleStartAll}
              disabled={!hasAnyResumable}
              title="Start / resume all"
              aria-label="Start all downloads"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <ListStart className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={handleStopAll}
              disabled={counts.active === 0}
              title="Stop all active"
              aria-label="Stop all active downloads"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <Square className="h-3 w-3" strokeWidth={1.7} />
            </button>

            <div className="mx-1 h-4 w-px bg-line" />

            {/* Delete & clean */}
            <button
              type="button"
              onClick={() => handleRemoveIds(toolbarTargets)}
              disabled={toolbarTargets.length === 0}
              title="Remove selected"
              aria-label="Remove selected"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-semantic-danger disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent disabled:hover:text-ink-2"
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={handleClearCompleted}
              disabled={counts.completed === 0}
              title="Clear completed history"
              aria-label="Clear completed history"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
            >
              <CheckCheck className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>

            <div className="mx-1 h-4 w-px bg-line" />

            {/* Queues & scheduler */}
            <button
              type="button"
              onClick={() => setActiveView("queue")}
              title="Queue manager"
              aria-label="Queue manager"
              className={`zf-press flex h-8 w-8 items-center justify-center rounded-lg ${
                activeView === "queue"
                  ? "bg-accent-muted text-accent-ink"
                  : "text-ink-2 hover:bg-raised hover:text-ink"
              }`}
            >
              <Layers className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => selectSidebarFilter("scheduled")}
              title="Scheduled downloads"
              aria-label="Scheduled downloads"
              className={`zf-press flex h-8 w-8 items-center justify-center rounded-lg ${
                activeView === "downloads" && sidebarFilter === "scheduled"
                  ? "bg-accent-muted text-accent-ink"
                  : "text-ink-2 hover:bg-raised hover:text-ink"
              }`}
            >
              <AlarmClock className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>

            <div className="mx-1 h-4 w-px bg-line" />

            {/* Quick tools */}
            <button
              type="button"
              onClick={() => openSettings("browser")}
              title="Browser extension & capture"
              aria-label="Browser extension"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink"
            >
              <Globe className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => openSettings("network")}
              title="Speed limit & connections"
              aria-label="Speed limit and connections"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink"
            >
              <Gauge className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => openSettings("statistics")}
              title="Download statistics"
              aria-label="Download statistics"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink"
            >
              <BarChart3 className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
            <button
              type="button"
              onClick={() => openSettings("general")}
              title="Settings (Ctrl+,)"
              aria-label="Settings"
              className="zf-press flex h-8 w-8 items-center justify-center rounded-lg text-ink-2 hover:bg-raised hover:text-ink"
            >
              <Settings className="h-3.5 w-3.5" strokeWidth={1.6} />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative flex w-36 items-center sm:w-44 lg:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-ink-3"
                strokeWidth={1.5}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape" && searchQuery) {
                    e.stopPropagation();
                    setSearchQuery("");
                  }
                }}
                placeholder="Search downloads"
                aria-label="Search downloads and queue"
                className="h-8 w-full rounded-lg border border-line-strong bg-card pl-8 pr-8 text-xs text-ink placeholder-ink-3 transition-colors focus:border-accent focus:outline-none md:pr-12"
              />
              <div className="absolute right-2 flex items-center gap-1">
                {searchQuery ? (
                  <>
                    <span className="rounded bg-raised px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-ink-2">
                      {filteredDownloads.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="rounded p-0.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
                    >
                      <X className="h-3 w-3" strokeWidth={1.75} />
                    </button>
                  </>
                ) : (
                  <kbd className="hidden rounded border border-line-strong bg-base px-1 py-0.5 font-mono text-[9.5px] text-ink-3 md:inline">
                    Ctrl K
                  </kbd>
                )}
              </div>
            </div>

            {backendMode === "tauri" && (
              <div className="ml-1 flex shrink-0 items-center gap-0.5 border-l border-line pl-2">
                <button
                  type="button"
                  onClick={() => void getCurrentWindow().minimize()}
                  title="Minimize"
                  aria-label="Minimize window"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-raised hover:text-ink"
                >
                  <Minus className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => void getCurrentWindow().toggleMaximize()}
                  title="Maximize"
                  aria-label="Maximize or restore window"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-raised hover:text-ink"
                >
                  <Square className="h-3 w-3" strokeWidth={1.75} />
                </button>
                <button
                  type="button"
                  onClick={() => void getCurrentWindow().close()}
                  title="Hide to tray"
                  aria-label="Close window to system tray"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-ink-3 transition-colors hover:bg-semantic-danger-muted hover:text-semantic-danger"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            )}
          </div>
        </header>

        {/* Main content card */}
        <main className="anim-shell flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-base shadow-panel transition-colors duration-200">

          {activeView === "queue" ? (
            <QueueView
              key="queue"
              items={downloads}
              searchQuery={searchQuery}
              settings={settings}
              onMove={handleQueueMove}
              onPriorityChange={handlePriorityChange}
              onUpdateSettings={handleUpdateSettings}
              onResume={(id) => resumeIds([id])}
              onPause={(id) => pauseIds([id])}
            />
          ) : (
            <div key={`downloads-${sidebarFilter}`} className="anim-view flex min-h-0 flex-1 flex-col overflow-hidden">
              {sidebarFilter === "trash" && (
                <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-sidebar/70 px-4 py-2.5 text-xs">
                  <div className="flex items-center gap-2 text-ink-2">
                    <Trash2 className="h-3.5 w-3.5 text-semantic-danger" strokeWidth={1.6} />
                    <span className="font-medium text-ink">Trash</span>
                    <span className="text-ink-3">
                      Restore accidentally removed links anytime.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleRestoreIds(Array.from(selectedIds))}
                        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-accent-line bg-accent-muted px-3 font-medium text-accent-ink transition-colors hover:bg-accent hover:text-accent-fg"
                      >
                        <RotateCcw className="h-3 w-3" strokeWidth={1.8} />
                        Restore ({selectedIds.size})
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={counts.trash === 0}
                      onClick={handleEmptyTrash}
                      className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-semantic-danger/30 bg-semantic-danger-muted px-3 font-medium text-semantic-danger transition-opacity hover:opacity-85 disabled:opacity-40"
                    >
                      <Trash2 className="h-3 w-3" strokeWidth={1.7} />
                      Empty trash
                    </button>
                  </div>
                </div>
              )}
              <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
              <table className="w-full table-fixed border-collapse text-left text-[13px]">
                <thead className="sticky top-0 z-10 border-b border-line bg-base/95 text-xs font-normal text-ink-3 backdrop-blur-sm">
                  <tr>
                    <th className="w-11 px-4 py-2.5">
                      <Checkbox
                        checked={allVisibleSelected}
                        onChange={toggleSelectAll}
                        ariaLabel="Select all visible downloads"
                      />
                    </th>
                    <th className="px-2 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort("safeFilename")}
                        className="transition-colors hover:text-ink"
                      >
                        Name {sortKey === "safeFilename" ? (sortAsc ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="w-[100px] whitespace-nowrap px-2 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleSort("totalBytes")}
                        className="inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-ink"
                      >
                        Size {sortKey === "totalBytes" ? (sortAsc ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="w-52 whitespace-nowrap px-4 py-3">
                      <button
                        type="button"
                        onClick={() => handleSort("status")}
                        className="inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-ink"
                      >
                        Status {sortKey === "status" ? (sortAsc ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="hidden w-[92px] whitespace-nowrap px-2 py-3 text-right xl:table-cell">
                      Time left
                    </th>
                    <th
                      className={`${
                        sidebarFilter === "trash"
                          ? "w-24"
                          : "hidden w-[116px] lg:table-cell"
                      } whitespace-nowrap pl-2 pr-5 py-3 text-right`}
                    >
                      <button
                        type="button"
                        onClick={() => handleSort("updatedAt")}
                        className="inline-flex items-center gap-1 whitespace-nowrap transition-colors hover:text-ink"
                      >
                        {sidebarFilter === "trash"
                          ? "Action"
                          : `Modified ${sortKey === "updatedAt" ? (sortAsc ? "↑" : "↓") : ""}`}
                      </button>
                    </th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-line">
                  {filteredDownloads.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-24 text-center">
                        <div className="mx-auto max-w-xs space-y-2">
                          <ArrowDownCircle
                            className="mx-auto h-7 w-7 text-ink-3"
                            strokeWidth={1.5}
                          />
                          <div className="text-sm font-medium text-ink">
                            {searchQuery.trim() ? "No downloads match" : "No downloads yet"}
                          </div>
                          <p className="text-xs leading-relaxed text-ink-3">
                            Click Add URL above or start any download in your browser.
                          </p>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredDownloads.map((item, rowIdx) => {
                      const Icon = getFileIcon(item.category);
                      const progress =
                        item.status === "completed"
                          ? 100
                          : getProgressPercent(item.downloadedBytes, item.totalBytes);
                      const isSelected = selectedIds.has(item.id);
                      const isActiveRow = detailId === item.id;

                      return (
                        <tr
                          key={item.id}
                          onClick={() => setDetailId(item.id)}
                          onDoubleClick={(e) => {
                            e.preventDefault();
                            setDetailId(item.id);
                            setContextMenu({ item, x: e.clientX, y: e.clientY });
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            setDetailId(item.id);
                            setContextMenu({ item, x: e.clientX, y: e.clientY });
                          }}
                          className={`anim-row ${rowHeightClass} cursor-pointer transition-[background-color,box-shadow] duration-200 ${
                            isActiveRow
                              ? "bg-raised shadow-[inset_2px_0_0_#047857]"
                              : isSelected
                                ? "bg-card"
                                : "hover:bg-card"
                          }`}
                          style={{ animationDelay: `${Math.min(rowIdx * 24, 144)}ms` }}
                        >
                          <td className="px-4" onClick={(e) => e.stopPropagation()}>
                            <Checkbox
                              checked={isSelected}
                              onChange={() => toggleRowSelect(item.id)}
                              ariaLabel={`Select ${item.safeFilename}`}
                            />
                          </td>

                          <td className="max-w-0 px-2">
                            <div className="flex min-w-0 items-center gap-3">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-sidebar text-ink-3">
                                <Icon className="h-4 w-4" strokeWidth={1.5} />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div
                                  className="truncate font-medium text-ink"
                                  title={item.safeFilename}
                                >
                                  {item.safeFilename}
                                </div>
                                <div className="truncate text-xs text-ink-3">
                                  {CATEGORY_LABELS[item.category]} · {item.host}
                                </div>
                              </div>
                            </div>
                          </td>

                          <td className="whitespace-nowrap px-2 text-right font-mono text-xs tabular-nums text-ink-2">
                            {item.status === "downloading" && !item.totalBytes
                              ? "Connecting"
                              : formatBytes(item.totalBytes)}
                          </td>

                          <td className="px-4">
                            {item.status === "completed" ? (
                              missingFileIds.has(item.id) ? (
                                <div
                                  className="space-y-1.5"
                                  title="Downloaded earlier, but this file is missing from disk (deleted or moved). Click Again to download a fresh copy."
                                >
                                  <div className="flex items-center justify-between gap-2 whitespace-nowrap text-xs">
                                    <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium text-semantic-warn">
                                      <AlertTriangle
                                        className="h-3.5 w-3.5 shrink-0"
                                        strokeWidth={1.8}
                                      />
                                      File missing
                                    </span>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void handleRedownload(item.id);
                                      }}
                                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-semantic-warn/35 bg-semantic-warn-muted px-2 py-0.5 text-[10.5px] font-medium text-semantic-warn transition-colors hover:bg-semantic-warn hover:text-white"
                                      title="Download a fresh copy"
                                    >
                                      <RotateCcw className="h-2.5 w-2.5" strokeWidth={2} />
                                      Again
                                    </button>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full border border-dashed border-semantic-warn/45 bg-semantic-warn-muted/60" />
                                </div>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 whitespace-nowrap text-xs">
                                    <span className="inline-flex items-center gap-1.5 font-medium text-accent-ink">
                                      <CheckCircle2
                                        className="h-3.5 w-3.5 shrink-0 text-accent"
                                        strokeWidth={1.7}
                                      />
                                      Complete
                                    </span>
                                    <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-ink-3">
                                      Merged
                                    </span>
                                  </div>
                                  <SegmentedProgressBar progress={100} status="completed" />
                                </div>
                              )
                            ) : item.status === "paused" ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 text-xs">
                                  {item.errorCode === "OFFLINE_RETRY" ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void resumeIds([item.id]);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-md border border-semantic-warn/35 bg-semantic-warn-muted px-2 py-0.5 text-[11px] font-medium text-semantic-warn transition-colors hover:bg-semantic-warn hover:text-white"
                                      title="Internet was offline — click to resume right where it stopped"
                                    >
                                      <RotateCcw className="h-3 w-3" strokeWidth={1.8} />
                                      Retry
                                    </button>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 text-semantic-warn">
                                      <Pause className="h-3 w-3" strokeWidth={1.5} />
                                      Paused
                                    </span>
                                  )}
                                  <span className="font-mono tabular-nums text-ink-3">
                                    {progress}%
                                  </span>
                                </div>
                                <SegmentedProgressBar
                                  progress={progress}
                                  status="paused"
                                  segments={item.segments}
                                />
                              </div>
                            ) : item.status === "failed" ? (
                              item.errorCode === "MEDIA_MISSING" ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBlockedNoticeItem(item);
                                  }}
                                  title={item.errorMessage || "Install yt-dlp to download videos"}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-semantic-warn/35 bg-semantic-warn-muted px-2 py-0.5 text-xs text-semantic-warn transition-colors hover:bg-semantic-warn hover:text-white"
                                >
                                  <AlertTriangle className="h-3 w-3" strokeWidth={1.7} />
                                  Needs yt-dlp
                                </button>
                              ) : isPermissionBlockedError(item.errorCode, item.errorMessage) ? (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setBlockedNoticeItem(item);
                                  }}
                                  title={item.errorMessage || "Blocked by site permissions"}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-raised px-2 py-0.5 text-xs text-ink-2 transition-colors hover:bg-line-strong hover:text-ink"
                                >
                                  <Lock className="h-3 w-3 text-ink-3" strokeWidth={1.7} />
                                  Not allowed
                                </button>
                              ) : (
                                <div className="space-y-1.5">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void resumeIds([item.id]);
                                      }}
                                      className="inline-flex items-center gap-1 rounded-md border border-semantic-warn/35 bg-semantic-warn-muted px-2 py-0.5 text-[11px] font-medium text-semantic-warn transition-colors hover:bg-semantic-warn hover:text-white"
                                      title={item.errorMessage || "Click to retry download"}
                                    >
                                      <RotateCcw className="h-3 w-3" strokeWidth={1.8} />
                                      Failed · Retry
                                    </button>
                                    <span className="font-mono tabular-nums text-ink-3">
                                      {progress}%
                                    </span>
                                  </div>
                                  <SegmentedProgressBar
                                    progress={progress}
                                    status="paused"
                                    segments={item.segments}
                                  />
                                </div>
                              )
                            ) : item.status === "queued" ? (
                              <span className="inline-flex items-center gap-1.5 text-xs text-ink-3">
                                <Clock className="h-3.5 w-3.5" strokeWidth={1.5} />
                                Queued
                              </span>
                            ) : item.status === "scheduled" ? (
                              <span
                                className="inline-flex items-center gap-1.5 text-xs text-ink-2"
                                title={item.scheduledAt ?? undefined}
                              >
                                <CalendarClock
                                  className="h-3.5 w-3.5 shrink-0 text-accent"
                                  strokeWidth={1.6}
                                />
                                <span className="truncate">
                                  {item.scheduledAt && !Number.isNaN(Date.parse(item.scheduledAt))
                                    ? new Date(item.scheduledAt).toLocaleString(undefined, {
                                        month: "short",
                                        day: "numeric",
                                        hour: "numeric",
                                        minute: "2-digit",
                                      })
                                    : item.scheduledAt ?? "Scheduled"}
                                </span>
                              </span>
                            ) : item.status === "cancelled" ? (
                              <span className="text-xs text-ink-3">Cancelled</span>
                            ) : item.status === "downloading" && item.downloadedBytes === 0 && !item.totalBytes ? (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-xs">
                                  <span className="font-medium text-accent-ink">Connecting…</span>
                                  <span className="font-mono text-[11px] text-ink-3">Waiting</span>
                                </div>
                                <div className="h-1 w-full overflow-hidden rounded-full bg-raised">
                                  <div className="anim-connecting h-full rounded-full bg-accent" />
                                </div>
                              </div>
                            ) : (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2 whitespace-nowrap font-mono text-xs tabular-nums">
                                  <span className="font-medium text-semantic-warn">
                                    {item.totalBytes
                                      ? `${progress}%`
                                      : formatBytes(item.downloadedBytes)}
                                  </span>
                                  <span className="shrink-0 text-ink-3">
                                    {formatSpeed(item.speedBytesPerSec)}
                                  </span>
                                </div>
                                {item.totalBytes ? (
                                  <SegmentedProgressBar
                                    progress={progress}
                                    status="downloading"
                                    segments={item.segments}
                                  />
                                ) : (
                                  <div className="h-2.5 w-full overflow-hidden rounded-[3px] bg-raised">
                                    <div className="anim-connecting h-full rounded-[2px] bg-semantic-warn" />
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          <td className="hidden whitespace-nowrap px-2 text-right font-mono text-xs tabular-nums text-ink-2 xl:table-cell">
                            {item.status === "downloading"
                              ? formatEta(
                                  item.totalBytes,
                                  item.downloadedBytes,
                                  item.speedBytesPerSec
                                )
                              : "—"}
                          </td>

                          <td
                            className={`${
                              sidebarFilter === "trash"
                                ? ""
                                : "hidden lg:table-cell"
                            } whitespace-nowrap pl-2 pr-5 text-right text-xs text-ink-3`}
                          >
                            {sidebarFilter === "trash" ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleRestoreIds([item.id]);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-card px-2 py-1 text-[11px] font-medium text-ink transition-colors hover:border-accent hover:text-accent-ink"
                              >
                                <RotateCcw className="h-3 w-3" strokeWidth={1.7} />
                                Restore
                              </button>
                            ) : (
                              formatDateLabel(item.updatedAt)
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
              </div>
            </div>
          )}

          {/* Footer status bar cleanly inside center card */}
          <footer className="flex h-11 shrink-0 items-center justify-between border-t border-line bg-base/70 px-4 text-xs">
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="select-all-footer"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAll}
                  ariaLabel="Select all downloads"
                />
                <label
                  htmlFor="select-all-footer"
                  className="cursor-pointer select-none text-ink-2"
                >
                  Select all
                </label>
              </div>
              <span className="font-mono tabular-nums text-ink-3">
                {selectedIds.size > 0
                  ? `${selectedIds.size} selected`
                  : `${counts.active} active · ${counts.completed} complete`}
              </span>
            </div>

            <div className="flex items-center gap-4">
              <span className="hidden font-mono text-[11px] text-ink-3 sm:inline">
                {platformLabel}
              </span>
              <div className="flex items-center gap-2 font-mono text-[11.5px] tabular-nums">
                <Gauge className="h-3.5 w-3.5 text-accent" strokeWidth={1.7} />
                <span className="text-ink-3">Speed</span>
                <span className="inline-flex items-center gap-0.5 font-medium text-accent-ink">
                  <ArrowDown className="h-3 w-3" strokeWidth={2} />
                  {formatSpeed(counts.aggregateSpeed)}
                </span>
                <span className="hidden text-ink-3 md:inline">
                  Peak{" "}
                  <span className="text-ink-2">
                    {formatSpeed(Math.max(0, ...speedSamplesKbps) * 1024)}
                  </span>
                </span>
              </div>
            </div>
          </footer>
        </main>
      </div>

      <NotificationCenter
        items={notifications}
        position={settings.notificationPosition}
        onDismiss={dismissNotification}
      />

      <FileContextMenu
        item={contextMenu?.item ?? null}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        onClose={() => setContextMenu(null)}
        onOpenFile={handleOpenFile}
        onShowInFolder={(item) => handleOpenFolder(item.destination)}
        onResume={(id) => resumeIds([id])}
        onPause={(id) => pauseIds([id])}
        onDownloadAgain={handleRedownload}
        onOpenSpeedLimit={() => openSettings("network")}
        onMoveCategory={handleCategoryChange}
        onMoveQueue={handleQueueMove}
        onCopyLink={handleCopyLink}
        onShowDetails={(id) => {
          setDetailId(id);
          setPropertiesItemId(null);
          setDetailsModalItemId(id);
        }}
        onShowProperties={(id) => {
          setDetailId(id);
          setDetailsModalItemId(null);
          setPropertiesItemId(id);
        }}
        onDelete={(id) => handleRemoveIds([id], false)}
        onDeleteWithFiles={(id) => handleRemoveIds([id], true)}
      />

      {/* Separate Windows-style Properties modal (F2 / right-click Properties...) */}
      {(() => {
        const propItem = propertiesItemId
          ? downloads.find((d) => d.id === propertiesItemId) ?? null
          : null;
        if (!propItem) return null;
        const extLabel = (propItem.safeFilename.split(".").pop() || "FILE").toUpperCase();
        return (
          <div
            className="anim-backdrop fixed inset-0 z-[82] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="File properties"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setPropertiesItemId(null);
            }}
          >
            <div className="anim-modal w-full max-w-sm overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
              <div className="flex items-center justify-between border-b border-line bg-sidebar px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-ink">
                    Properties
                  </h2>
                  <p className="truncate text-[11px] text-ink-3">File summary</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPropertiesItemId(null)}
                  aria-label="Close properties"
                  className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
                >
                  <X className="h-4 w-4" strokeWidth={1.6} />
                </button>
              </div>

              <div className="space-y-3.5 p-5 text-xs">
                <div>
                  <div className="mb-1 text-[11px] text-ink-3">Name</div>
                  <div className="break-all rounded-lg border border-line bg-base px-3 py-2 font-medium text-ink">
                    {propItem.safeFilename}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Type</div>
                    <div className="mt-0.5 font-mono font-medium text-ink">{extLabel} file</div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Size</div>
                    <div className="mt-0.5 font-mono font-medium tabular-nums text-ink">
                      {formatBytes(propItem.totalBytes ?? propItem.downloadedBytes)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Status</div>
                    <div
                      className={`mt-0.5 font-medium capitalize ${
                        missingFileIds.has(propItem.id) ? "text-semantic-warn" : "text-ink"
                      }`}
                    >
                      {missingFileIds.has(propItem.id)
                        ? "Downloaded (Missing)"
                        : propItem.status}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Location</div>
                    <div className="mt-0.5 truncate font-medium text-ink">
                      {formatShortLocation(propItem.category, settings.autoCategorizeSubfolders)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Created</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {formatDateLabel(propItem.createdAt)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Modified</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {formatDateLabel(propItem.updatedAt)}
                    </div>
                  </div>
                </div>

                <div>
                  <label htmlFor="prop-category" className="mb-1 block text-[11px] text-ink-3">
                    Category
                  </label>
                  <CustomSelect<DownloadCategory>
                    id="prop-category"
                    value={propItem.category}
                    options={(Object.keys(CATEGORY_LABELS) as DownloadCategory[]).map((cat) => ({
                      value: cat,
                      label: CATEGORY_LABELS[cat],
                    }))}
                    onChange={(cat) => handleCategoryChange(propItem.id, cat)}
                    ariaLabel="Change file category"
                  />
                  <p className="mt-1 text-[10.5px] text-ink-3">
                    Only changes Zentra&apos;s folder tab — your file stays safe on disk.
                  </p>
                </div>

                {/* Security & Integrity (SHA-256 + Windows Defender) */}
                {propItem.status === "completed" && !missingFileIds.has(propItem.id) && backendMode === "tauri" && (
                  <div className="space-y-2 rounded-xl border border-line bg-base p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={checksumState?.id === propItem.id && checksumState.loading}
                        onClick={async () => {
                          const prevExp =
                            checksumState?.id === propItem.id ? checksumState.expected : "";
                          setChecksumState({ id: propItem.id, loading: true, expected: prevExp });
                          const res = await apiVerifyChecksum(backendMode, propItem.destination);
                          setChecksumState({
                            id: propItem.id,
                            loading: false,
                            hash: res.sha256 || undefined,
                            expected: prevExp,
                            error: res.error || undefined,
                          });
                        }}
                        className="h-7 rounded-lg border border-line-strong bg-card px-2.5 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-50"
                      >
                        {checksumState?.id === propItem.id && checksumState.loading
                          ? "Hashing…"
                          : "Verify SHA-256"}
                      </button>
                      <button
                        type="button"
                        disabled={defenderState?.id === propItem.id && defenderState.loading}
                        onClick={async () => {
                          setDefenderState({ id: propItem.id, loading: true });
                          const res = await apiScanWithDefender(backendMode, propItem.destination);
                          setDefenderState({
                            id: propItem.id,
                            loading: false,
                            clean: res.clean,
                            message: res.message,
                          });
                        }}
                        className="h-7 rounded-lg border border-line-strong bg-card px-2.5 text-[11px] font-medium text-ink hover:bg-raised disabled:opacity-50"
                      >
                        {defenderState?.id === propItem.id && defenderState.loading
                          ? "Scanning…"
                          : "Defender scan"}
                      </button>
                    </div>

                    {checksumState?.id === propItem.id && (checksumState.hash || checksumState.error) && (
                      <div className="space-y-1.5 pt-1">
                        {checksumState.error ? (
                          <div className="text-[11px] text-semantic-danger">{checksumState.error}</div>
                        ) : (
                          <>
                            <div className="break-all rounded border border-line bg-card px-2 py-1 font-mono text-[10px] text-ink-2">
                              {checksumState.hash}
                            </div>
                            <input
                              type="text"
                              value={checksumState.expected}
                              onChange={(e) =>
                                setChecksumState((prev) =>
                                  prev ? { ...prev, expected: e.target.value } : prev
                                )
                              }
                              placeholder="Paste expected SHA-256 to compare…"
                              className="h-7 w-full rounded border border-line-strong bg-card px-2 font-mono text-[10.5px] text-ink focus:border-accent focus:outline-none"
                            />
                            {checksumState.expected.trim().length > 0 && (
                              <div
                                className={`text-[11px] font-medium ${
                                  checksumState.expected.trim().toLowerCase() === checksumState.hash
                                    ? "text-accent-ink"
                                    : "text-semantic-danger"
                                }`}
                              >
                                {checksumState.expected.trim().toLowerCase() === checksumState.hash
                                  ? "SHA-256 match — file verified!"
                                  : "SHA-256 mismatch — file may be altered or corrupt."}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}

                    {defenderState?.id === propItem.id && defenderState.message && (
                      <div
                        className={`text-[11px] font-medium ${
                          defenderState.clean ? "text-accent-ink" : "text-semantic-warn"
                        }`}
                      >
                        {defenderState.message}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => void handleOpenFolder(propItem.destination)}
                    className="h-8 rounded-lg border border-line-strong bg-base px-3 font-medium text-ink hover:bg-raised"
                  >
                    Show in folder
                  </button>
                  {propItem.status === "completed" && !missingFileIds.has(propItem.id) && (
                    <button
                      type="button"
                      onClick={() => void handleOpenFile(propItem)}
                      className="h-8 rounded-lg bg-accent px-3.5 font-medium text-accent-fg hover:bg-accent-hover"
                    >
                      Open
                    </button>
                  )}
                  {missingFileIds.has(propItem.id) && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleRedownload(propItem.id);
                        setPropertiesItemId(null);
                      }}
                      className="h-8 rounded-lg bg-accent px-3.5 font-medium text-accent-fg hover:bg-accent-hover"
                    >
                      Download again
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setPropertiesItemId(null)}
                    className="h-8 rounded-lg border border-line-strong bg-card px-3 font-medium text-ink-2 hover:bg-raised"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Separate technical Details modal (right-click Details) */}
      {(() => {
        const detItem = detailsModalItemId
          ? downloads.find((d) => d.id === detailsModalItemId) ?? null
          : null;
        if (!detItem) return null;
        const detPct =
          detItem.status === "completed"
            ? 100
            : getProgressPercent(detItem.downloadedBytes, detItem.totalBytes);
        const engineLabel =
          detItem.tempPath?.endsWith(".zentra.part")
            ? detItem.acceptsRanges
              ? "HTTP Multi-chunk"
              : "HTTP Single-stream"
            : "Media Engine (yt-dlp)";
        return (
          <div
            className="anim-backdrop fixed inset-0 z-[82] flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Download transfer details"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setDetailsModalItemId(null);
            }}
          >
            <div className="anim-modal w-full max-w-md overflow-hidden rounded-2xl border border-line-strong bg-card shadow-modal">
              <div className="flex items-center justify-between border-b border-line bg-sidebar px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="truncate text-sm font-semibold text-ink">
                    Transfer details
                  </h2>
                  <p className="truncate text-[11px] text-ink-3">{detItem.host}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailsModalItemId(null)}
                  aria-label="Close details"
                  className="rounded-lg p-1.5 text-ink-3 transition-colors hover:bg-raised hover:text-ink"
                >
                  <X className="h-4 w-4" strokeWidth={1.6} />
                </button>
              </div>

              <div className="space-y-3.5 p-5 text-xs">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="capitalize text-ink-2">{detItem.status}</span>
                    <span className="font-mono tabular-nums text-ink">
                      {detPct}% · {formatBytes(detItem.downloadedBytes)} /{" "}
                      {formatBytes(detItem.totalBytes)}
                    </span>
                  </div>
                  <SegmentedProgressBar
                    progress={detPct}
                    status={detItem.status === "completed" ? "completed" : detItem.status === "paused" ? "paused" : "downloading"}
                    segments={detItem.segments}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Engine</div>
                    <div className="mt-0.5 font-medium text-ink">{engineLabel}</div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Resume support</div>
                    <div className="mt-0.5 font-medium text-ink">
                      {detItem.acceptsRanges ? "Yes (Byte ranges)" : "No / Auto"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Speed</div>
                    <div className="mt-0.5 font-mono font-medium tabular-nums text-ink">
                      {detItem.speedBytesPerSec > 0
                        ? `${formatBytes(detItem.speedBytesPerSec)}/s`
                        : "—"}
                    </div>
                  </div>
                  <div className="rounded-lg border border-line bg-base px-3 py-2">
                    <div className="text-[10.5px] text-ink-3">Chunks</div>
                    <div className="mt-0.5 font-mono font-medium tabular-nums text-ink">
                      {detItem.segments?.length || 1}
                    </div>
                  </div>
                </div>

                <div>
                  <div className="mb-1 text-[11px] text-ink-3">Download ID</div>
                  <div className="truncate rounded-lg border border-line bg-base px-3 py-1.5 font-mono text-[11px] text-ink-2">
                    {detItem.id}
                  </div>
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px] text-ink-3">
                    <span>Source URL</span>
                    {backendMode === "tauri" && detItem.status !== "completed" && (
                      <button
                        type="button"
                        onClick={() => {
                          setRefreshUrlOpen((v) => !v);
                          setRefreshUrlInput(detItem.url);
                        }}
                        className="font-medium text-accent-ink hover:underline"
                      >
                        {refreshUrlOpen ? "Cancel" : "Refresh expired link"}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 rounded-lg border border-line bg-base px-3 py-2">
                    <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-ink-2">
                      {detItem.url}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyLink(detItem.url)}
                      className="shrink-0 rounded-md border border-line-strong bg-card px-2 py-0.5 text-[10.5px] font-medium text-ink hover:bg-raised"
                    >
                      Copy
                    </button>
                  </div>
                  {refreshUrlOpen && (
                    <div className="mt-2 flex items-center gap-2">
                      <input
                        type="url"
                        value={refreshUrlInput}
                        onChange={(e) => setRefreshUrlInput(e.target.value)}
                        placeholder="Paste fresh download link…"
                        className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-base px-2.5 font-mono text-[11px] text-ink focus:border-accent focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await apiRefreshDownloadUrl(
                              backendMode,
                              detItem.id,
                              refreshUrlInput.trim()
                            );
                            setDownloads((prev) =>
                              prev.map((d) =>
                                d.id === detItem.id
                                  ? {
                                      ...d,
                                      url: refreshUrlInput.trim(),
                                      errorCode: undefined,
                                      errorMessage: undefined,
                                    }
                                  : d
                              )
                            );
                            setRefreshUrlOpen(false);
                            showToast("Link refreshed — click Resume to continue!");
                          } catch (err) {
                            showToast(`Invalid link: ${String(err)}`);
                          }
                        }}
                        className="h-8 shrink-0 rounded-lg bg-accent px-3 text-[11px] font-medium text-accent-fg hover:bg-accent-hover"
                      >
                        Save link
                      </button>
                    </div>
                  )}
                </div>

                {detItem.errorMessage && (
                  <div className="rounded-lg border border-semantic-warn/30 bg-semantic-warn-muted px-3 py-2 text-[11.5px] text-ink-2">
                    {detItem.errorCode ? `[${detItem.errorCode}] ` : ""}
                    {detItem.errorMessage}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleRedownload(detItem.id);
                      setDetailsModalItemId(null);
                    }}
                    className="h-8 rounded-lg border border-line-strong bg-base px-3 font-medium text-ink hover:bg-raised"
                  >
                    Download again
                  </button>
                  {detItem.status !== "completed" && detItem.status !== "downloading" && (
                    <button
                      type="button"
                      onClick={() => {
                        void resumeIds([detItem.id]);
                        setDetailsModalItemId(null);
                      }}
                      className="h-8 rounded-lg bg-accent px-3.5 font-medium text-accent-fg hover:bg-accent-hover"
                    >
                      Resume
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDetailsModalItemId(null)}
                    className="h-8 rounded-lg border border-line-strong bg-card px-3 font-medium text-ink-2 hover:bg-raised"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <AddDownloadModal
        isOpen={addModalOpen}
        isDesktop={isDesktop}
        backendMode={backendMode}
        smartSort={settings.autoCategorizeSubfolders}
        initialUrl={modalInitialUrl}
        defaultFolder={settings.defaultFolder}
        disk={diskSpace}
        onClose={() => setAddModalOpen(false)}
        onConfirm={handleConfirmAdd}
      />

      <ConfirmActionModal
        state={confirmAction}
        onClose={() => setConfirmAction(null)}
      />

      <SiteBlockedModal
        item={blockedNoticeItem}
        onClose={() => setBlockedNoticeItem(null)}
        onRemove={(id) => void executeRemoveIds([id], false)}
      />

      <DownloadCompleteModal
        completedItems={completedBatch}
        activeItems={activeDownloads}
        smartSort={settings.autoCategorizeSubfolders}
        onOpen={(item) => void handleOpenFile(item)}
        onShowInFolder={(item) => void handleOpenFolder(item.destination)}
        onClose={() => setCompletedBatch([])}
      />

      <ConfirmPopupModal
        request={confirmRequest}
        backendMode={backendMode}
        defaultFolder={settings.defaultFolder}
        smartSort={settings.autoCategorizeSubfolders}
        connectionsPerDownload={settings.connectionsPerDownload}
        onClose={() => setConfirmRequest(null)}
        onStart={handleConfirmBridgeStart}
      />

      <SettingsView
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        initialSection={settingsSection}
        platformLabel={platformLabel}
        isDesktop={isDesktop}
        stats={stats}
        statsLoading={statsLoading}
        onRefreshStats={() => void refreshStats()}
        onRequestResetStats={handleRequestResetStats}
        onUpdate={handleUpdateSettings}
        onResetDefaults={handleResetSettings}
        onExportDiagnostics={handleExportDiagnostics}
        onExportQueue={handleExportQueue}
        onImportQueue={(file) => void handleImportQueue(file)}
        onCheckUpdates={() => apiCheckForUpdates(backendMode)}
        onOpenExternalUrl={(url) => void apiOpenExternalUrl(backendMode, url)}
        onClearCompleted={handleClearCompleted}
        onTestNotification={(kind) =>
          notify(
            kind,
            "Test notification",
            "Sorted cleanly into Downloads/Zentra/Documents",
            true
          )
        }
        completedCount={counts.completed}
      />
    </div>
  );
}
