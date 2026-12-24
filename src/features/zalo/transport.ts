import type { NativeBridge } from '@/features/zalo/desktop-only.mjs';
import { DESKTOP_REQUIRED, nativeAvailable, nativeCall } from '@/features/zalo/desktop-only.mjs';
import { replayAttached } from '@/features/zalo/reattach.mjs';
import type { JsonObject } from '@/shared/json';
import { isTauri, invoke as tauriInvoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

const key = 'lumina-zalo-web-session';
function localOrigin() {
  return location.protocol === 'http:' && location.hostname === '127.0.0.1' && !!location.port;
}
function readWebSession(): string | null {
  if (!localOrigin()) return null;
  const match = /^#zalo-session=([0-9a-f]{64})$/.exec(location.hash);
  if (match) {
    sessionStorage.setItem(key, match[1]!);
    history.replaceState(null, '', location.pathname + location.search);
  }
  const saved = sessionStorage.getItem(key);
  return saved && /^[0-9a-f]{64}$/.test(saved) ? saved : null;
}
const webSession = readWebSession();
function desktop() {
  return nativeAvailable(isTauri(), (window as Window & { __TAURI_INTERNALS__?: NativeBridge }).__TAURI_INTERNALS__);
}
export function hasNativeBridge(): boolean {
  return desktop() || !!webSession;
}
async function webCall<T>(command: string, args?: JsonObject): Promise<T> {
  if (!webSession) throw new Error(DESKTOP_REQUIRED);
  const response = await fetch('/api/zalo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lumina-Session': webSession },
    body: JSON.stringify({ command, args: args ?? {} }),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
  });
  if (!response.ok) throw new Error('Không kết nối được dịch vụ Zalo cục bộ.');
  const result: { ok: boolean; data?: T; error?: string } = await response.json();
  if (!result.ok) throw new Error(typeof result.error === 'string' ? result.error : 'Không thể sử dụng Zalo cục bộ.');
  return result.data as T;
}
export function invoke<T = void>(command: string, args?: JsonObject): Promise<T> {
  return desktop() ? nativeCall(true, () => tauriInvoke<T>(command, args)) : webCall<T>(command, args);
}
/** Tin đến của tài khoản Zalo chạy nền (không phải tài khoản đang hiện). Chỉ có trên app desktop. */
export async function listenToZaloBackground<T>(listener: (event: T) => void): Promise<void> {
  if (desktop()) await listen<T>('zalo-background', ({ payload }) => listener(payload));
}
export async function listenToZalo<T>(listener: (event: T) => void): Promise<void> {
  if (desktop()) {
    await listen<T>('zalo-event', ({ payload }) => listener(payload));
    return;
  }
  if (!webSession) return;
  const attached = await webCall<{
    attemptId: string | null;
    connected: boolean;
    pendingSends: boolean;
    partial: boolean;
    events: T[];
    since: number;
  }>('reattach');
  let since = attached.since;
  replayAttached(attached, listener);
  if (attached.attemptId && attached.partial) {
    listener({ type: 'reattach_partial' } as T);
    if (attached.connected) void webCall('zalo_groups_sync').catch(() => listener({ type: 'transport_error' } as T));
  }
  const poll = async () => {
    try {
      const result = await webCall<{ lost: boolean; events: { id: number; event: T }[] }>('events', { since });
      if (result.lost) listener({ type: 'transport_error' } as T);
      for (const item of result.events) {
        since = item.id;
        listener(item.event);
      }
    } catch {
      listener({ type: 'transport_error' } as T);
    }
    window.setTimeout(() => void poll(), 1000);
  };
  void poll();
}
