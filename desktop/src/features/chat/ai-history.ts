export type HistoryTurn = { question: string; answer: string; time: number };
export type HistoryChat = { id: string; turns: HistoryTurn[] };

/** Xóa một cuộc trò chuyện và chọn cuộc kế tiếp (cùng vị trí, nếu không có thì cuộc trước đó, không còn thì rỗng). */
export function removeChat<T extends { id: string }>(chats: T[], id: string, selected: string) {
  const at = chats.findIndex((item) => item.id === id);
  if (at < 0) return { chats, selected };
  const next = chats.filter((item) => item.id !== id);
  if (selected !== id) return { chats: next, selected };
  return { chats: next, selected: (next[at] ?? next[at - 1])?.id ?? '' };
}

/** Lọc theo tiêu đề và nội dung lượt đầu, không phân biệt hoa thường. */
export function searchChats<T extends HistoryChat>(chats: T[], query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return chats;
  return chats.filter((item) => {
    const first = item.turns[0];
    return !!first && (first.question + ' ' + first.answer).toLowerCase().includes(needle);
  });
}
