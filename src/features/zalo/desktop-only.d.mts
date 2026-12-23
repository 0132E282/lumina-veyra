export const DESKTOP_REQUIRED: string;
export function nativeAvailable(tauri: boolean, bridge: unknown): boolean;
export function runDesktopOnly(desktop: boolean, action: () => Promise<void>): Promise<void>;
export function nativeCall<T>(desktop: boolean, action: () => Promise<T>): Promise<T>;
