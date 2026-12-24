import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useAgentContext } from '@/features/agent/agent-context';
import { PublishingForm } from '@/features/publishing/PublishingForm';
import { PublishingTable } from '@/features/publishing/PublishingTable';
import { infoOf, newDraft, type Draft } from '@/features/publishing/publishingModel';
import { useState, type MouseEvent } from 'react';

export function PublishingWorkspace({
  onOpenService,
}: {
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const [drafts, setDrafts] = useState<Draft[]>(() => [newDraft()]);
  const [openId, setOpenId] = useState<string | null>(null);
  const update = (id: string, changes: Partial<Draft>) =>
    setDrafts((items) => items.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  // Agent nhận nơi đăng và nội dung các bài đang soạn trong phiên; chỉ chèn/thay khi người dùng bấm nút.
  const openIndex = drafts.findIndex((item) => item.id === openId);
  const openDraft = openIndex >= 0 ? drafts[openIndex] : undefined;
  const target = openDraft ?? drafts[0];
  useAgentContext({
    id: 'content:drafts',
    title: 'Nội dung · Bài đăng',
    scope: 'content',
    quickPrompts: ['Viết lại hấp dẫn hơn', 'Rút gọn', 'Dịch sang tiếng Anh', 'Gợi ý hashtag'],
    summary: () =>
      drafts
        .map((item, index) => `Bài ${index + 1} (${infoOf(item.destination).title}):\n${item.text.trim() || '(trống)'}`)
        .join('\n\n'),
    actions: target
      ? [
          {
            label: `Thay nội dung Bài ${drafts.indexOf(target) + 1}`,
            run: (text) => update(target.id, { text, status: 'Bản nháp' }),
          },
          {
            label: `Thêm vào cuối Bài ${drafts.indexOf(target) + 1}`,
            run: (text) =>
              update(target.id, { text: target.text ? `${target.text}\n\n${text}` : text, status: 'Bản nháp' }),
          },
        ]
      : [],
  });
  async function copy(draft: Draft) {
    try {
      await navigator.clipboard.writeText(draft.text);
      update(draft.id, { status: 'Đã sao chép — chưa xác nhận đăng' });
    } catch {
      update(draft.id, { status: 'Không sao chép được; hãy sao chép thủ công' });
    }
  }
  const addDraft = () => setDrafts((items) => [...items, newDraft()]);
  const remove = (id: string) => {
    setDrafts((items) => items.filter((item) => item.id !== id));
    setOpenId((current) => (current === id ? null : current));
  };
  return (
    <main className="m-0 box-border flex min-h-[calc(100vh-64px)] w-full max-w-none flex-col gap-5 px-8 pt-8 pb-14 max-[560px]:px-3.5 max-[560px]:pt-6 max-[560px]:pb-10 dark:bg-(--base) dark:text-(--ink)">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold tracking-[1.2px] text-[#7b8494]">NỘI DUNG</div>
          <h1 className="m-0 text-[2em] font-bold">Chuẩn bị bài đăng</h1>
          <p className="mt-1.5 max-w-[62ch] text-sm leading-normal text-(--muted)">
            Soạn nhiều bài và chọn nơi đăng cho từng bài. Bản nháp chỉ được giữ trong phiên; bài cá nhân, nhóm và
            LinkedIn cần được đăng thủ công.
          </p>
        </div>
        <button className={`${ui.button} ${ui.btnPrimaryTone}`} type="button" onClick={addDraft}>
          <Icon name="plus" size={16} />
          Thêm bài
        </button>
      </header>
      {drafts.length === 0 ? (
        <section
          className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-(--line) px-5 py-12 text-center"
          aria-label="Chưa có bài nháp"
        >
          <span
            className="grid size-14 place-items-center rounded-[14px] bg-(--blue-soft) text-(--blue)"
            aria-hidden="true"
          >
            <Icon name="content" size={28} />
          </span>
          <h2 className="mt-2 text-lg">Chưa có bài nháp nào</h2>
          <p className="mb-2 text-sm text-(--muted)">Tạo một bài để soạn nội dung và chọn nơi đăng.</p>
          <button className={`${ui.button} ${ui.btnPrimaryTone}`} type="button" onClick={addDraft}>
            <Icon name="plus" size={16} />
            Tạo bài đầu tiên
          </button>
        </section>
      ) : openDraft ? (
        <PublishingForm
          draft={openDraft}
          index={openIndex}
          onBack={() => setOpenId(null)}
          onChange={(changes) => update(openDraft.id, changes)}
          onCopy={() => void copy(openDraft)}
          onDelete={() => remove(openDraft.id)}
          onOpenService={onOpenService}
        />
      ) : (
        <PublishingTable drafts={drafts} onOpen={setOpenId} onDelete={remove} />
      )}
    </main>
  );
}
