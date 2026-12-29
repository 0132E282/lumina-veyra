// Sticker của kênh chat. Kênh nào gửi được sticker thì đưa vào một `StickerApi`; giao diện dùng chung.
export type Sticker = { id: number; preview: string };
export type StickerPack = { cid: string; name: string; stickers: Sticker[] };
export type StickerSection = { title: string; packs: SavedPack[] };
export type StickerApi = {
  store: () => Promise<StickerSection[]>;
  pack: (link: string) => Promise<StickerPack>;
  suggest: (keyword: string) => Promise<Sticker[]>;
  send: (sticker: Sticker) => void;
};

/** Bộ đã thêm vào kho: chỉ nhớ tên và ảnh bìa, sticker tải lại khi mở. */
export type SavedPack = { cid: string; name: string; cover: string };
const KEY = 'lumina.sticker-packs';

/** Bảng biểu cảm nhờ app chuyển sang trang Chợ sticker. */
export const OPEN_MARKET = 'lumina-open-stickers';
export const openStickerMarket = () => window.dispatchEvent(new Event(OPEN_MARKET));

export function savedPacks(): SavedPack[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function savePacks(packs: SavedPack[]) {
  localStorage.setItem(KEY, JSON.stringify(packs.slice(0, 40)));
}

/** Chỉ gợi ý khi ô nhập là emoji hoặc một từ ngắn, như Zalo. */
export function stickerKeyword(draft: string) {
  const text = draft.trim();
  if (!text || text.length > 10 || /\s\S+\s|[/@:\d]/.test(text)) return '';
  return text;
}
