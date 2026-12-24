import { ui } from '@/components/ui';
import { closeConnectDialog, refreshProviders, useAi } from '@/features/ai/aiCli';
import { ProviderKeys, secondaryButton } from '@/features/ai/ProviderKeys';
import { useEffect } from 'react';

export function ConnectDialog() {
  const ai = useAi();

  useEffect(() => {
    if (!ai.connectOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) closeConnectDialog();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [ai.connectOpen]);

  if (!ai.connectOpen) return null;
  return (
    <div
      className={ui.overlay}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) closeConnectDialog();
      }}
    >
      <section
        className="w-[min(100%,460px)] rounded-[14px] border border-(--line) bg-white p-[22px] shadow-[0_18px_54px_rgba(20,30,60,.24)]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connect-title"
      >
        <h2 id="connect-title" className="mt-0 mb-2 text-xl text-(--ink)">
          Kết nối AI
        </h2>

        <ProviderKeys />
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className={secondaryButton}
            onClick={() => {
              void refreshProviders();
            }}
            disabled={ai.checking}
          >
            {ai.checking ? 'Đang kiểm tra…' : 'Kiểm tra lại'}
          </button>
          <button
            type="button"
            className="min-h-10 cursor-pointer rounded-[5px] border border-(--blue) bg-(--blue) px-[18px] text-base leading-tight font-[650] text-white disabled:cursor-not-allowed disabled:border-[#e8ebf1] disabled:bg-[#e8ebf1] disabled:text-[#9da49b]"
            onClick={closeConnectDialog}
          >
            Xong
          </button>
        </div>
      </section>
    </div>
  );
}
