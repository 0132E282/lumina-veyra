type Line = { sender?: string; text: string; self: boolean };
export type VeyraThreadContext = { id: string; title: string; summary: () => string };

type ThreadContextInput = {
  channel: string;
  accountId?: string | null;
  threadId?: string | null;
  name?: string;
  messages: readonly Line[];
};

/** Only the selected conversation's visible text; no other account's data is consulted. */
export function makeVeyraThreadContext({
  channel,
  accountId,
  threadId,
  name,
  messages,
}: ThreadContextInput): VeyraThreadContext | null {
  if (!accountId || !threadId) return null;
  return {
    id: `inbox:${channel}:${accountId}:${threadId}`,
    title: name ? `Hộp thư · ${name}` : 'Hộp thư',
    summary: () => {
      const recent = messages
        .filter((line) => line.text.trim())
        .slice(-15)
        .map((line) => `${line.self ? 'Tôi' : line.sender || name || 'Đối phương'}: ${line.text.trim().slice(0, 300)}`);
      return `Kênh: ${channel}\nHội thoại: ${name ?? ''}\nCác tin gần nhất đang hiển thị:\n${recent.join('\n') || '(chưa có tin văn bản)'}`;
    },
  };
}
