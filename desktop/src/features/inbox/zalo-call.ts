import { invoke } from '@tauri-apps/api/core';

/** Zalo cannot place calls through the connection Lumina uses: open the installed Zalo app and say so. Resolves to the message to show. */
export async function openZaloForCall(name: string): Promise<string> {
  try {
    await invoke('open_zalo_app');
    return `Đã mở Zalo. Chọn ${name} trong Zalo để bắt đầu cuộc gọi.`;
  } catch {
    return 'Không mở được ứng dụng Zalo. Hãy cài Zalo cho máy tính hoặc gọi trên điện thoại.';
  }
}
