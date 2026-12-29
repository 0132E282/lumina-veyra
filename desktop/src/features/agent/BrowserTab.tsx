import { Icon } from '@/components/Icon';
import { toggleSideBrowser } from '@/shared/side-browser';
import { isTauri } from '@tauri-apps/api/core';
import { useState } from 'react';

const EDGE_BUTTON =
  'grid w-full cursor-pointer place-items-center py-2.5 hover:bg-(--blue-soft) focus-visible:bg-(--blue-soft) dark:hover:bg-(--raised) dark:focus-visible:bg-(--raised)';

/** Một tab mép phải: mở Agent (khi trang có Agent) và bật/tắt trình duyệt nhúng ở nửa phải cửa sổ. */
export function BrowserTab({ onOpenAgent }: { onOpenAgent?: () => void }) {
  const [error, setError] = useState('');
  const hasBrowser = isTauri();
  if (!hasBrowser && !onOpenAgent) return null;
  async function toggle() {
    setError('');
    try {
      await toggleSideBrowser();
    } catch (reason) {
      setError(String(reason));
    }
  }
  return (
    <div className="fixed top-1/2 right-0 z-40 flex w-7 -translate-y-1/2 flex-col divide-y divide-(--blue-line) overflow-hidden rounded-l-[10px] border border-r-0 border-(--blue-line) bg-white text-(--blue) opacity-70 shadow-[-2px_2px_10px_rgba(28,32,29,.1)] transition-opacity duration-200 focus-within:opacity-100 hover:opacity-100 motion-reduce:transition-none dark:divide-(--line) dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)">
      {onOpenAgent ? (
        <button
          type="button"
          className={EDGE_BUTTON}
          onClick={onOpenAgent}
          aria-label="Mở Agent"
          title="Mở Agent theo ngữ cảnh"
        >
          <Icon name="ai" size={16} />
        </button>
      ) : null}
      {hasBrowser ? (
        <button
          type="button"
          className={EDGE_BUTTON}
          onClick={() => void toggle()}
          aria-label="Bật hoặc tắt trình duyệt"
          title={error || 'Trình duyệt bên phải'}
        >
          <Icon name="globe" size={16} />
        </button>
      ) : null}
    </div>
  );
}
