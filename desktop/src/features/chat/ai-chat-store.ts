// Một kho trò chuyện chung cho mọi model: đổi Claude/Codex vẫn làm tiếp trên cùng cuộc.
// localStorage để đọc ngay; bản lưu trên đĩa (app_state) để không mất khi dữ liệu trình duyệt bị xóa.

export const CHATS_KEY = 'lumina.ai.chats.v1';
const DISK_NAME = 'ai-chats';
/** Khóa cũ tách theo từng model/tài khoản AI. Bản web (sessionStorage) không gộp. */
const LEGACY_PREFIX = CHATS_KEY + '.';

type Stored = { id: string; turns: { time: number }[] };

export function parseChats<T extends Stored>(json: string | null): T[] {
  try {
    const data: unknown = JSON.parse(json ?? '[]');
    return Array.isArray(data) ? data.filter((item) => item?.id && Array.isArray(item.turns) && item.turns.length) : [];
  } catch {
    return [];
  }
}

const lastTime = (chat: Stored) => chat.turns.at(-1)?.time ?? 0;

/** Trùng id thì giữ bản mới hơn; cuộc vừa dùng đứng trước. */
export function mergeChats<T extends Stored>(lists: T[][]): T[] {
  const byId = new Map<string, T>();
  for (const chat of lists.flat()) {
    const kept = byId.get(chat.id);
    if (!kept || lastTime(chat) > lastTime(kept)) byId.set(chat.id, chat);
  }
  return [...byId.values()].sort((left, right) => lastTime(right) - lastTime(left));
}

/** Đọc kho chung; lần đầu thì gộp các kho cũ (giữ nguyên khóa cũ). */
export function loadSharedChats<T extends Stored>(local: Storage): T[] {
  const saved = local.getItem(CHATS_KEY);
  if (saved !== null) return parseChats<T>(saved);
  const legacy = Object.keys(local).filter((key) => key.startsWith(LEGACY_PREFIX) && !key.startsWith(LEGACY_PREFIX + 'web.'));
  return mergeChats(legacy.map((key) => parseChats<T>(local.getItem(key))));
}

let pending: ReturnType<typeof setTimeout> | null = null;

// Nạp khi cần để phần gộp kho chạy được trong test không có cấu hình ứng dụng.
const cli = async (name: string, args: Record<string, string>) =>
  (await import('@/shared/luminaCli')).requestLuminaCli(name, args);

/** Ghi trễ một nhịp: câu trả lời đang chạy cập nhật liên tục. */
export function writeDiskChats(json: string) {
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => void cli('app_state_put', { name: DISK_NAME, json }).catch(() => {}), 800);
}

export async function readDiskChats<T extends Stored>(): Promise<T[]> {
  const json = await cli('app_state_get', { name: DISK_NAME }).catch(() => null);
  return parseChats<T>(typeof json === 'string' ? json : null);
}
