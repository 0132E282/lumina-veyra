import { invoke, isTauri } from '@tauri-apps/api/core';
import type { MouseEvent } from 'react';

/** Opens a web address in the system browser (the app window itself never navigates away); outside the desktop app the link behaves as usual. */
export function openExternalLink(event: MouseEvent<HTMLAnchorElement>, url: string) {
  if (!isTauri() || !/^https?:\/\//i.test(url)) return;
  event.preventDefault();
  void invoke('open_external_link', { url }).catch(() => {});
}
