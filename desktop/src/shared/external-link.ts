import { showSideBrowser } from '@/shared/side-browser';
import { invoke, isTauri } from '@tauri-apps/api/core';
import type { MouseEvent } from 'react';

/** Opens a web address in the in-app browser, or the system browser from windows that have none (the app window itself never navigates away); outside the desktop app the link behaves as usual. */
export function openExternalLink(event: MouseEvent<HTMLAnchorElement>, url: string) {
  if (!isTauri() || !/^https?:\/\//i.test(url)) return;
  event.preventDefault();
  void showSideBrowser(url).catch(() => invoke('open_external_link', { url }).catch(() => {}));
}
