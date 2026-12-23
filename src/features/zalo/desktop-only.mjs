export const DESKTOP_REQUIRED = 'Kết nối Zalo cần ứng dụng Lumina desktop.';
export function nativeAvailable(tauri, bridge) {
  return !!tauri && typeof bridge?.invoke === 'function' && typeof bridge?.transformCallback === 'function';
}
export function runDesktopOnly(desktop, action) {
  return desktop ? action() : Promise.resolve();
}
export function nativeCall(desktop, action) {
  return desktop ? action() : Promise.reject(new Error(DESKTOP_REQUIRED));
}
