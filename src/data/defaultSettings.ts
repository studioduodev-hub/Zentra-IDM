import type { AppSettings, DiskSpaceInfo } from "../types/download";

export const DEFAULT_SETTINGS: AppSettings = {
  defaultFolder: "Downloads/Zentra",
  askEveryTime: true,
  conflictBehavior: "rename",
  autoCategorizeSubfolders: true,
  verifyContentLength: true,
  confirmBeforeDelete: false,
  maxConcurrentDownloads: 3,
  connectionsPerDownload: 12,
  globalSpeedLimitKbps: 0,
  requestTimeoutSec: 30,
  maxRetries: 3,
  speedScaleMode: "auto",
  rowDensity: "comfortable",
  sidebarWidget: "speed",
  sidebarOpen: true,
  uiMode: "power",
  enableNotifications: true,
  notifyOnStart: true,
  notifyOnComplete: true,
  notifyOnPause: true,
  notifyOnFail: true,
  notificationPosition: "bottom-right",
  notificationDurationSec: 4,
  autoOpenFolderOnComplete: false,
  startWithSystem: false,
  clipboardMonitoring: false,
  browserIntegrationEnabled: true,
  interceptAllFileTypes: true,
  interceptFileTypes:
    "exe,msi,dmg,pkg,apk,zip,rar,7z,tar,gz,pdf,doc,docx,ppt,pptx,xls,xlsx,mp4,mkv,avi,mov,webm,mp3,wav,flac,m4a,jpg,jpeg,png,webp,gif,svg,bin,iso,gguf,safetensors,pt,onnx",
  reduceMotion: false,
  cleanTempOnCancel: false,
};

export const EMPTY_DISK_SPACE: DiskSpaceInfo = {
  mountPoint: "Downloads/Zentra",
  totalBytes: 0,
  availableBytes: 0,
  usedBytes: 0,
  usedPercent: 0,
};
