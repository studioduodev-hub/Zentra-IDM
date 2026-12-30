// Unified backend adapter for Zentra.
// Priority:
//   1. Tauri 2 Rust engine (when running inside compiled `zentra.exe`)
//   2. Local real Node.js download engine (`http://127.0.0.1:49322`)
//   3. None (clear offline notice — never pretends to download!)

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  DiskSpaceInfo,
  DownloadCategory,
  DownloadItem,
  DownloadSegment,
  DownloadStatsReport,
  MediaInfoResult,
  ProbeResult,
  QueuePriority,
  StartDownloadPayload,
} from "../types/download";
import type { BridgeDownloadRequest } from "../components/ConfirmPopupModal";

export const LOCAL_ENGINE_URL = "http://127.0.0.1:49322";

export type BackendMode = "tauri" | "local-server" | "none";

export interface PlatformInfo {
  os: string;
  arch: string;
  defaultDownloadDir: string;
  appVersion: string;
  phase: string;
  ytdlpAvailable?: boolean;
  ytdlpVersion?: string | null;
  ffmpegAvailable?: boolean;
}

export interface CpuUsageInfo {
  usagePercent: number;
  coreCount: number;
}

export interface ProgressEventPayload {
  id: string;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBytesPerSec: number;
  status: DownloadItem["status"];
  segments?: DownloadSegment[];
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function detectBackendMode(): Promise<{
  mode: BackendMode;
  platform: PlatformInfo | null;
}> {
  if (isTauriRuntime()) {
    try {
      const info = await invoke<PlatformInfo>("get_platform_info");
      return { mode: "tauri", platform: info };
    } catch {
      // fall through
    }
  }

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1800);
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/platform`, {
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    if (res.ok) {
      const info = (await res.json()) as PlatformInfo;
      return { mode: "local-server", platform: info };
    }
  } catch {
    // local server not running
  }

  return { mode: "none", platform: null };
}

export async function apiGetDiskSpace(
  mode: BackendMode,
  targetPath?: string | null
): Promise<DiskSpaceInfo | null> {
  if (mode === "tauri") {
    return invoke<DiskSpaceInfo | null>("get_disk_space_info", {
      targetPath: targetPath || null,
    });
  }
  if (mode === "local-server") {
    const qs = targetPath ? `?path=${encodeURIComponent(targetPath)}` : "";
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/disk${qs}`);
    if (res.ok) return (await res.json()) as DiskSpaceInfo | null;
  }
  return null;
}

export async function apiGetCpuUsage(mode: BackendMode): Promise<CpuUsageInfo | null> {
  if (mode === "tauri") {
    return invoke<CpuUsageInfo>("get_system_cpu_usage");
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/cpu`);
    if (res.ok) return (await res.json()) as CpuUsageInfo;
  }
  return null;
}

export async function apiSetTrayStatus(
  mode: BackendMode,
  status: "idle" | "downloading" | "paused" | "error",
  tooltip?: string
): Promise<void> {
  if (mode !== "tauri") return;
  try {
    await invoke("set_tray_status", { status, tooltip: tooltip ?? null });
  } catch {
    // ignore tray update errors on unsupported platforms
  }
}

export async function apiListDownloads(mode: BackendMode): Promise<DownloadItem[]> {
  if (mode === "tauri") {
    return invoke<DownloadItem[]>("list_downloads");
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/downloads`);
    if (res.ok) return (await res.json()) as DownloadItem[];
  }
  return [];
}

export async function apiProbeUrl(mode: BackendMode, rawUrl: string): Promise<ProbeResult> {
  if (mode === "tauri") {
    return invoke<ProbeResult>("probe_download_url", { rawUrl });
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/probe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: rawUrl }),
    });
    return (await res.json()) as ProbeResult;
  }
  throw new Error("Local download engine is not running.");
}

export async function apiStartDownload(
  mode: BackendMode,
  payload: StartDownloadPayload & { formatId?: string | null }
): Promise<DownloadItem> {
  if (mode === "tauri") {
    return invoke<DownloadItem>("start_download", { request: payload });
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/downloads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Failed to start download" }));
      throw new Error(err.error || "Failed to start download");
    }
    return (await res.json()) as DownloadItem;
  }
  throw new Error("Open the Zentra app first.");
}

export async function apiStartMediaDownload(
  mode: BackendMode,
  payload: {
    url: string;
    filename: string;
    folder: string;
    category: DownloadCategory;
    smartSort: boolean;
    startPaused?: boolean;
    formatId?: string | null;
    audioFormat?: string | null;
    clipStart?: string | null;
    clipEnd?: string | null;
    openWhenFinished?: boolean;
    totalBytes?: number | null;
  }
): Promise<DownloadItem> {
  if (mode === "tauri") {
    return invoke<DownloadItem>("start_media_download", { request: payload });
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/media/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Media download failed" }));
      throw new Error(err.error || "Media download failed");
    }
    return (await res.json()) as DownloadItem;
  }
  throw new Error("Open the Zentra app first.");
}

export async function apiFetchMediaFormats(
  mode: BackendMode,
  url: string
): Promise<MediaInfoResult> {
  if (mode === "tauri") {
    return invoke<MediaInfoResult>("fetch_media_formats", { rawUrl: url });
  }
  if (mode === "local-server") {
    const res = await fetch(
      `${LOCAL_ENGINE_URL}/api/media/formats?url=${encodeURIComponent(url)}`
    );
    return (await res.json()) as MediaInfoResult;
  }
  return { valid: false, formats: [], error: "Backend offline" };
}

export async function apiPauseDownload(mode: BackendMode, id: string): Promise<void> {
  if (mode === "tauri") {
    await invoke("pause_download", { id });
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/downloads/${encodeURIComponent(id)}/pause`, {
      method: "POST",
    });
  }
}

export async function apiResumeDownload(mode: BackendMode, id: string): Promise<void> {
  if (mode === "tauri") {
    await invoke("resume_download", { id });
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/downloads/${encodeURIComponent(id)}/resume`, {
      method: "POST",
    });
  }
}

export async function apiPauseAll(mode: BackendMode): Promise<number> {
  if (mode === "tauri") {
    return invoke<number>("pause_all_downloads");
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/downloads/pause-all`, {
      method: "POST",
    });
    if (res.ok) {
      const data = (await res.json()) as { paused?: number };
      return data.paused ?? 0;
    }
  }
  return 0;
}

export async function apiRemoveDownload(
  mode: BackendMode,
  id: string,
  deleteFiles = false
): Promise<void> {
  if (mode === "tauri") {
    await invoke("remove_download", { id, deleteFile: deleteFiles });
    return;
  }
  if (mode === "local-server") {
    const qs = deleteFiles ? "?deleteFiles=true" : "";
    await fetch(`${LOCAL_ENGINE_URL}/api/downloads/${encodeURIComponent(id)}${qs}`, {
      method: "DELETE",
    });
  }
}

export async function apiTrashDownload(
  mode: BackendMode,
  id: string,
  deleteFile = false
): Promise<void> {
  if (mode === "tauri") {
    await invoke("trash_download", { id, deleteFile });
    return;
  }
  await apiRemoveDownload(mode, id, deleteFile);
}

export async function apiRestoreDownload(mode: BackendMode, id: string): Promise<void> {
  if (mode === "tauri") {
    await invoke("restore_download", { id });
  }
}

export async function apiEmptyTrash(
  mode: BackendMode,
  deleteFiles = false
): Promise<number> {
  if (mode === "tauri") {
    return invoke<number>("empty_trash", { deleteFiles });
  }
  return 0;
}

export async function apiGetPendingPopup(): Promise<BridgeDownloadRequest | null> {
  if (!isTauriRuntime()) return null;
  try {
    return await invoke<BridgeDownloadRequest | null>("get_pending_popup");
  } catch {
    return null;
  }
}

export async function apiClearPendingPopup(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("clear_pending_popup");
  } catch {
    // ignore
  }
}

export async function apiClosePopupWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("close_popup_window");
  } catch {
    // ignore
  }
}

export async function apiGetPendingDone(): Promise<DownloadItem[]> {
  if (!isTauriRuntime()) return [];
  try {
    return await invoke<DownloadItem[]>("get_pending_done");
  } catch {
    return [];
  }
}

export async function apiClearPendingDone(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("clear_pending_done");
  } catch {
    // ignore
  }
}

export async function apiCloseDoneWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invoke("close_done_window");
  } catch {
    // ignore
  }
}

export async function apiRedownload(mode: BackendMode, id: string): Promise<void> {
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/downloads/${encodeURIComponent(id)}/redownload`, {
      method: "POST",
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "Re-download failed" }));
      throw new Error(err.error || "Re-download failed");
    }
  } else if (mode === "tauri") {
    await invoke("redownload_item", { id });
  }
}

export async function apiGetStats(mode: BackendMode): Promise<DownloadStatsReport | null> {
  if (mode === "local-server") {
    try {
      const res = await fetch(`${LOCAL_ENGINE_URL}/api/stats`);
      if (res.ok) return (await res.json()) as DownloadStatsReport;
    } catch {
      return null;
    }
  }
  return null;
}

export async function apiClearStats(mode: BackendMode): Promise<DownloadStatsReport | null> {
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/stats`, { method: "DELETE" });
    if (res.ok) return (await res.json()) as DownloadStatsReport;
  }
  return null;
}

export async function apiOpenFile(mode: BackendMode, path: string): Promise<void> {
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/open-file`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({ error: "File not found on disk" }));
      throw new Error(err.error || "File not found on disk");
    }
  } else if (mode === "tauri") {
    await invoke("open_download_file", { path });
  }
}

export async function apiCheckMissingFiles(mode: BackendMode): Promise<string[]> {
  if (mode === "tauri") {
    try {
      return await invoke<string[]>("check_missing_files");
    } catch {
      return [];
    }
  }
  return [];
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion?: string | null;
  updateAvailable: boolean;
  releaseUrl: string;
  notes?: string | null;
  error?: string | null;
}

export interface ChecksumResult {
  ok: boolean;
  sha256?: string | null;
  error?: string | null;
}

export interface DefenderScanResult {
  available: boolean;
  clean: boolean;
  message: string;
}

export async function apiOpenExternalUrl(mode: BackendMode, url: string): Promise<void> {
  if (mode === "tauri") {
    await invoke("open_external_url", { url });
  } else if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

export async function apiCheckForUpdates(mode: BackendMode): Promise<UpdateCheckResult> {
  if (mode === "tauri") {
    return invoke<UpdateCheckResult>("check_for_updates");
  }
  return {
    currentVersion: "0.3.0",
    latestVersion: null,
    updateAvailable: false,
    releaseUrl: "https://github.com/studioduodev-hub/Zentra-IDM/releases",
    notes: null,
    error: "Open the desktop app to check for updates.",
  };
}

export async function apiRefreshDownloadUrl(
  mode: BackendMode,
  id: string,
  newUrl: string
): Promise<void> {
  if (mode === "tauri") {
    await invoke("refresh_download_url", { id, newUrl });
    return;
  }
  throw new Error("Refresh expired link is available in the desktop app.");
}

export async function apiVerifyChecksum(
  mode: BackendMode,
  path: string
): Promise<ChecksumResult> {
  if (mode === "tauri") {
    return invoke<ChecksumResult>("verify_file_checksum", { path });
  }
  return { ok: false, sha256: null, error: "Available in desktop app." };
}

export async function apiScanWithDefender(
  mode: BackendMode,
  path: string
): Promise<DefenderScanResult> {
  if (mode === "tauri") {
    return invoke<DefenderScanResult>("scan_with_defender", { path });
  }
  return {
    available: false,
    clean: false,
    message: "Available in the Windows desktop app.",
  };
}

export async function apiPatchDownload(
  mode: BackendMode,
  id: string,
  patch: { category?: DownloadCategory; priority?: QueuePriority }
): Promise<void> {
  if (mode === "tauri") {
    if (patch.category) {
      await invoke("update_download_category", { id, category: patch.category });
    }
    if (patch.priority) {
      await invoke("update_download_priority", { id, priority: patch.priority });
    }
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/downloads/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
  }
}

export async function apiUpdateQueueOrder(
  mode: BackendMode,
  orderedIds: string[]
): Promise<void> {
  if (mode === "tauri") {
    await invoke("update_queue_order", { orderedIds });
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/queue/order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderedIds }),
    });
  }
}

export async function apiLoadSettings(mode: BackendMode): Promise<string | null> {
  if (mode === "tauri") {
    return invoke<string | null>("get_settings");
  }
  if (mode === "local-server") {
    const res = await fetch(`${LOCAL_ENGINE_URL}/api/settings`);
    if (res.ok) {
      const data = await res.json();
      return data ? JSON.stringify(data) : null;
    }
  }
  return null;
}

export async function apiSaveSettings(
  mode: BackendMode,
  settingsObj: Record<string, unknown>
): Promise<void> {
  if (mode === "tauri") {
    await invoke("save_settings", { settingsJson: JSON.stringify(settingsObj) });
    await invoke("update_engine_config", {
      config: {
        connectionsPerDownload: settingsObj.connectionsPerDownload,
        maxConcurrentDownloads: settingsObj.maxConcurrentDownloads,
        globalSpeedLimitKbps: settingsObj.globalSpeedLimitKbps,
        maxRetries: settingsObj.maxRetries,
        requestTimeoutSec: settingsObj.requestTimeoutSec,
      },
    }).catch(() => {});
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/settings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(settingsObj),
    });
  }
}

export async function apiOpenFolder(mode: BackendMode, path: string): Promise<void> {
  if (mode === "tauri") {
    await invoke("open_download_folder", { path });
    return;
  }
  if (mode === "local-server") {
    await fetch(`${LOCAL_ENGINE_URL}/api/open-folder`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
  }
}

export async function apiGetAutostart(mode: BackendMode): Promise<boolean | null> {
  if (mode === "tauri") {
    try {
      return await invoke<boolean>("get_autostart");
    } catch {
      return null;
    }
  }
  return null;
}

export async function apiSetAutostart(mode: BackendMode, enabled: boolean): Promise<void> {
  if (mode === "tauri") {
    await invoke("set_autostart", { enabled });
  }
}

export async function subscribeEvents(
  mode: BackendMode,
  handlers: {
    onProgress: (p: ProgressEventPayload) => void;
    onUpdated: (item: DownloadItem) => void;
    onBridgeRequest: (req: BridgeDownloadRequest) => void;
  }
): Promise<() => void> {
  if (mode === "tauri") {
    const u1 = await listen<ProgressEventPayload>("download-progress", (e) =>
      handlers.onProgress(e.payload)
    );
    const u2 = await listen<DownloadItem>("download-updated", (e) =>
      handlers.onUpdated(e.payload)
    );
    const u3 = await listen<BridgeDownloadRequest>("bridge-download-request", (e) =>
      handlers.onBridgeRequest(e.payload)
    );
    return () => {
      u1();
      u2();
      u3();
    };
  }

  if (mode === "local-server") {
    const source = new EventSource(`${LOCAL_ENGINE_URL}/api/events`);
    source.addEventListener("download-progress", (e) => {
      try {
        handlers.onProgress(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    source.addEventListener("download-updated", (e) => {
      try {
        handlers.onUpdated(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    source.addEventListener("bridge-download-request", (e) => {
      try {
        handlers.onBridgeRequest(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    return () => source.close();
  }

  return () => {};
}
