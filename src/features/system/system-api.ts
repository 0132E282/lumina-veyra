import { invoke } from '@tauri-apps/api/core';

/** Dữ liệu đọc trực tiếp từ hệ điều hành qua lệnh Tauri; không lưu, không gửi đi đâu. */
export type Overview = {
  os: string;
  ram: { total: number; used: number; available: number; swapTotal: number; swapUsed: number };
  /** Chi tiết kiểu Activity Monitor từ `vm_stat` (chỉ macOS). */
  memory: { app: number; wired: number; compressed: number; cached: number; used: number } | null;
  /** Áp lực bộ nhớ từ `sysctl` (chỉ macOS); `percent` = 100 - kern.memorystatus_level. */
  pressure: { level: 'normal' | 'warn' | 'critical'; percent: number | null } | null;
  cpuUsage: number | null;
  cpuTimes: { user: number; system: number; idle: number } | null;
  cpuCores: number;
  processCount: number;
  disks: { name: string; mount: string; fs: string; total: number; available: number; removable: boolean }[];
  processes: Proc[];
  cleanupSupported: boolean;
};
export type Proc = {
  pid: number;
  name: string;
  memory: number;
  cpu: number | null;
  threads: number | null;
  user: string | null;
  app: string | null;
  appName: string | null;
};

export type CleanupItem = { id: string; name: string; bytes: number; files: number; partial: boolean };
export type CleanupGroup = {
  id: string;
  label: string;
  description: string;
  risk: 'safe' | 'careful';
  permanent: boolean;
  bytes: number;
  files: number;
  items: CleanupItem[];
  error: string | null;
};
export type ScanResult = { scanId: string; groups: CleanupGroup[] };
export type RunReport = {
  done: { id: string; name: string; bytes: number; permanent: boolean }[];
  failed: { id: string; name: string; error: string }[];
  movedToTrashBytes: number;
  deletedBytes: number;
};

/** `sort`: "memory" | "cpu" chọn 60 tiến trình đầu; `query` lọc theo tên (tối đa 64 ký tự, lọc ở backend). */
export const systemOverview = (sort: 'memory' | 'cpu', query: string) =>
  invoke<Overview>('system_overview', { sort, query });
/** Icon PNG (data URL) của gói `.app` do backend tạo từ icns trong gói; `null` nếu không có. Chỉ macOS. */
export const appIcon = (bundle: string) => invoke<string | null>('app_icon', { bundle });
export const cleanupScan = () => invoke<ScanResult>('cleanup_scan');
/** Chỉ gửi ID do lần quét cấp; đường dẫn do backend giữ và tự xác thực lại. */
export const cleanupRun = (scanId: string, itemIds: string[], confirmPermanent: boolean) =>
  invoke<RunReport>('cleanup_run', { scanId, itemIds, confirmPermanent });

export function formatBytes(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = count;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index++;
  }
  const text =
    value >= 100 || index === 0
      ? String(Math.round(value))
      : value.toLocaleString('vi-VN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return `${text} ${units[index]}`;
}

export function errorText<Thrown>(failure: Thrown): string {
  const text = typeof failure === 'string' ? failure : failure instanceof Error ? failure.message : '';
  if (/not allowed|Command .* not found/i.test(text))
    return 'Ứng dụng chưa được cấp quyền cho lệnh này. Hãy build lại ứng dụng.';
  return text || 'Đã xảy ra lỗi không xác định.';
}
