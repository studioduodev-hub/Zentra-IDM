export type DownloadStatus =
  | "downloading"
  | "paused"
  | "completed"
  | "queued"
  | "failed"
  | "cancelled"
  | "scheduled";

/**
 * Exact 7 smart subfolders automatically created inside `Downloads/Zentra/`.
 */
export type DownloadCategory =
  | "applications"
  | "videos"
  | "pictures"
  | "music"
  | "documents"
  | "games"
  | "others";

export type QueuePriority = "high" | "normal" | "low";

export type SidebarFilter =
  | "all"
  | "unfinished"
  | "active"
  | "queue"
  | "completed"
  | "failed"
  | "scheduled"
  | "trash"
  | `cat:${DownloadCategory}`;

export type ActiveView = "downloads" | "queue";

export type ConflictBehavior = "rename" | "ask" | "choose-folder";

export type RowDensity = "comfortable" | "compact";

export type SpeedScaleMode = "100-kbps" | "1000-kbps" | "100-mbps" | "auto";

export type SidebarWidgetMode = "speed" | "disk";

export type UiMode = "standard" | "power";

export type NotificationPosition = "bottom-right" | "top-right";

export type NotificationKind = "started" | "completed" | "paused" | "failed" | "info";

export interface ToastNotification {
  id: string;
  kind: NotificationKind;
  title: string;
  message?: string;
}

export interface DownloadSegment {
  index: number;
  start: number;
  end: number;
  downloaded: number;
  status: string;
}

export interface DownloadItem {
  id: string;
  url: string;
  host: string;
  safeFilename: string;
  destination: string;
  tempPath?: string;
  category: DownloadCategory;
  status: DownloadStatus;
  totalBytes: number | null;
  downloadedBytes: number;
  speedBytesPerSec: number;
  acceptsRanges: boolean;
  segments?: DownloadSegment[];
  etag?: string;
  lastModified?: string;
  contentType?: string;
  priority: QueuePriority;
  queuePosition?: number;
  scheduledAt?: string;
  errorCode?: string;
  errorMessage?: string;
  deletedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AppSettings {
  defaultFolder: string;
  askEveryTime: boolean;
  conflictBehavior: ConflictBehavior;
  autoCategorizeSubfolders: boolean;
  verifyContentLength: boolean;
  confirmBeforeDelete: boolean;
  maxConcurrentDownloads: number;
  connectionsPerDownload: number;
  globalSpeedLimitKbps: number;
  requestTimeoutSec: number;
  maxRetries: number;
  speedScaleMode: SpeedScaleMode;
  rowDensity: RowDensity;
  sidebarWidget: SidebarWidgetMode;
  sidebarOpen: boolean;
  uiMode: UiMode;
  enableNotifications: boolean;
  notifyOnStart: boolean;
  notifyOnComplete: boolean;
  notifyOnPause: boolean;
  notifyOnFail: boolean;
  notificationPosition: NotificationPosition;
  notificationDurationSec: number;
  autoOpenFolderOnComplete: boolean;
  startWithSystem: boolean;
  showSplashOnStartup: boolean;
  autoDefenderScan: boolean;
  clipboardMonitoring: boolean;
  browserIntegrationEnabled: boolean;
  interceptAllFileTypes: boolean;
  interceptFileTypes: string;
  reduceMotion: boolean;
  cleanTempOnCancel: boolean;
}

export interface DiskSpaceInfo {
  mountPoint: string;
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  usedPercent: number;
}

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  host?: string;
  suggestedFilename?: string;
  error?: string;
}

export interface ProbeResult {
  valid: boolean;
  finalUrl?: string | null;
  host?: string | null;
  suggestedFilename?: string | null;
  totalBytes?: number | null;
  contentType?: string | null;
  acceptsRanges: boolean;
  etag?: string | null;
  lastModified?: string | null;
  category?: DownloadCategory | null;
  previewUrl?: string | null;
  isResolvedPage?: boolean;
  error?: string | null;
}

export interface StartDownloadPayload {
  url: string;
  filename: string;
  folder: string;
  category: DownloadCategory;
  startPaused: boolean;
  scheduledAt?: string | null;
  smartSort?: boolean;
  totalBytes: number | null;
  acceptsRanges: boolean;
  etag?: string | null;
  lastModified?: string | null;
  contentType?: string | null;
}

export interface MediaToolsStatus {
  ytdlpAvailable: boolean;
  ytdlpVersion?: string | null;
  ffmpegAvailable: boolean;
  ffmpegVersion?: string | null;
}

export interface MediaFormatOption {
  formatId: string;
  ext: string;
  label: string;
  height?: number | null;
  fps?: number | null;
  filesize?: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
}

export interface MediaInfoResult {
  valid: boolean;
  title?: string | null;
  artist?: string | null;
  thumbnail?: string | null;
  host?: string | null;
  durationSec?: number | null;
  formats: MediaFormatOption[];
  audioFormats?: MediaFormatOption[];
  error?: string | null;
}

export interface StatsEntry {
  id: string;
  filename: string;
  host: string;
  category: DownloadCategory;
  bytes: number;
  completedAt: string;
}

export interface DownloadStatsReport {
  todayBytes: number;
  todayFiles: number;
  weekBytes: number;
  weekFiles: number;
  monthBytes: number;
  monthFiles: number;
  allTimeBytes: number;
  allTimeFiles: number;
  daily30: Array<{ date: string; bytes: number; files: number }>;
  topSites: Array<{ host: string; bytes: number; files: number }>;
  byCategory: Array<{ category: string; bytes: number; files: number }>;
  recentHistory: StatsEntry[];
}
