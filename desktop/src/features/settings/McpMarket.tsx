import { ui } from '@/components/ui';
import { requestLuminaCli } from '@/shared/luminaCli';
import { useEffect, useState } from 'react';

interface McpItem {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
}

function message(failure: unknown) {
  return failure instanceof Error ? failure.message : 'Không tải được Marketplace MCP.';
}

const tabs = [
  { id: 'all', label: 'Tất cả', shows: () => true },
  { id: 'on', label: 'Đã bật', shows: (item: McpItem) => item.enabled },
] as const;
type Tab = (typeof tabs)[number];

const tabBase =
  'flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 border-0 border-b-2 bg-transparent px-2.5 text-[13px] font-semibold ';

/**
 * Công cụ MCP cho AI. Nguồn: danh sách duyệt sẵn trong cli/configs/mcp.toml.
 * Bật/tắt là tùy chọn riêng của Lumina, CLI lưu trên máy này (mcp-enabled.json).
 */
export function McpMarket() {
  const [items, setItems] = useState<McpItem[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>(tabs[0]);
  const shown = items.filter(tab.shows);

  async function load(command: string, input: Record<string, unknown>) {
    setBusy(true);
    setError('');
    try {
      // Bật lần đầu phải tải gói về nên cần chờ lâu hơn mặc định.
      setItems(await requestLuminaCli<McpItem[]>(command, input, 180_000));
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }
  useEffect(() => {
    void load('ai_mcp_list', {});
  }, []);

  return (
    <>
      <h1 id="account-title">Marketplace MCP</h1>
      <p className={ui.hint}>
        Tick một lần là cài, dùng được với Claude, ChatGPT, Gemini CLI và cả model dùng API key. AI chỉ gọi công cụ khi
        câu hỏi cần lên mạng, trong đoạn chat chưa có tin nhắn hay dữ liệu riêng; AI chỉ đọc, không bấm hay gửi.
      </p>
      {error && (
        <p className={ui.settingsError} role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-1 border-b border-(--line)" role="tablist" aria-label="Lọc MCP">
        {tabs.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item}
            onClick={() => setTab(item)}
            className={tabBase + (tab === item ? 'border-(--blue) text-(--blue)' : 'border-transparent text-(--muted)')}
          >
            {item.label}
            <span className="rounded-full bg-(--blue-soft) px-1.5 text-[11px] text-(--blue)">
              {items.filter(item.shows).length}
            </span>
          </button>
        ))}
      </div>
      <ul className="m-0 mt-3 grid list-none gap-3 p-0" role="tabpanel">
        {shown.map((item) => (
          <li key={item.id}>
            <label className="flex cursor-pointer items-center gap-4 rounded-[13px] border border-(--line) p-4">
              <input
                type="checkbox"
                className="size-5 flex-none cursor-pointer"
                checked={item.enabled}
                disabled={busy}
                onChange={() => void load('ai_mcp_set', { id: item.id, enabled: !item.enabled })}
              />
              <span className="grid min-w-0 gap-1">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
            </label>
          </li>
        ))}
      </ul>
      {!busy && !error && shown.length === 0 && <p className={ui.hint}>Chưa bật công cụ nào.</p>}
    </>
  );
}
