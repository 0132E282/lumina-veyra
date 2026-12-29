import { invoke } from '@tauri-apps/api/core';

// Trình duyệt thuộc cửa sổ, không thuộc màn hình đang xem: giữ trạng thái khi đổi trang.
let shown = false;

/** Hiện trình duyệt trong app; có `url` thì chuyển tới trang đó. */
export async function showSideBrowser(url?: string) {
  await invoke('side_browser', { open: true, ...(url && { url }) });
  shown = true;
}

export async function toggleSideBrowser() {
  if (!shown) return showSideBrowser();
  await invoke('side_browser', { open: false });
  shown = false;
}
