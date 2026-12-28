import { requestLuminaCli } from '@/features/ai/luminaCli';
import { subscribeLuminaEvents } from '@/features/ai/luminaEvents';
import { isTauri } from '@tauri-apps/api/core';

// Messenger and Discord run in the Lumina CLI. Same calling shape as Tauri's `invoke` / `listen`, so failures reject with the message string.
// Opening a login window and confirming a send wait on the page, so the limit is well above the longest native wait.
const TIMEOUT_MS = 90_000;

export async function invoke<T = void>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    return (await requestLuminaCli(command, args, TIMEOUT_MS)) as T;
  } catch (error) {
    // Outside the desktop app keep the Error, so screens show their own "desktop only" text.
    throw isTauri() && error instanceof Error ? error.message : error;
  }
}

export function listen<T = unknown>(topic: string, handler: (event: { payload: T }) => void): Promise<() => void> {
  if (!isTauri()) return Promise.resolve(() => undefined);
  return Promise.resolve(subscribeLuminaEvents(topic, (event) => handler({ payload: event as T })));
}
