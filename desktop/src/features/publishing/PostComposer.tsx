import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { usePublishingAccounts } from '@/features/publishing/api';
import { characterLimit, type Draft } from '@/features/publishing/draft';
import { DestinationSelector } from '@/features/publishing/DestinationSelector';
import { PostEditor } from '@/features/publishing/PostEditor';
import { ManualDestinations } from '@/features/publishing/ManualDestinations';
import { PublishingHistory } from '@/features/publishing/PublishingHistory';
import { PublishPanel } from '@/features/publishing/PublishPanel';
import type { MouseEvent } from 'react';

export function PostComposer({
  draft,
  index,
  onBack,
  onChange,
  onDelete,
  onOpenService,
  onOpenAi,
}: {
  draft: Draft;
  index: number;
  onBack: () => void;
  onChange: (changes: Partial<Draft>) => void;
  onDelete: () => void;
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
  onOpenAi: () => void;
}) {
  const { pages, profiles, loading, error } = usePublishingAccounts();
  return (
    <section
      className="flex w-full flex-col gap-5"
      aria-label={`Bài ${index + 1}`}
    >
      <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 sm:gap-3">
        <button
          type="button"
          className={`${ui.btnSecondaryTone} inline-flex min-h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-2.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) sm:px-3`}
          aria-label="Danh sách"
          onClick={onBack}
        >
          <span aria-hidden="true">←</span><span className="hidden sm:inline">Danh sách</span>
        </button>
        <div className="min-w-0">
          <h1 className="m-0 text-xl font-bold leading-tight text-(--ink) sm:text-2xl">Bài {index + 1}</h1>
          <p className="mt-1 mb-0 text-[13px] leading-5 text-(--muted)">Bản nháp và lịch sử đăng được lưu trên máy.</p>
        </div>
        <button
          type="button"
          className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-(--line) bg-transparent px-3 text-[13px] font-semibold text-(--danger) hover:bg-(--danger)/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)"
          aria-label={`Xóa Bài ${index + 1}`}
          onClick={onDelete}
        >
          <Icon name="trash" size={16} />
          Xóa bài
        </button>
      </header>
      <div className="@container min-w-0">
      <div className="grid min-w-0 gap-5 @[900px]:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] @[900px]:items-start">
      <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-(--line) bg-(--surface) p-3.5 sm:p-5 dark:bg-(--raised)" aria-label="Nội dung bài đăng">
      <PostEditor draft={draft} limit={characterLimit(draft)} onChange={onChange} onOpenAi={onOpenAi} />
      <PublishingHistory />
      </section>
      <aside className="flex min-w-0 flex-col gap-4 rounded-xl border border-(--line) bg-(--surface) p-3.5 sm:p-5 dark:bg-(--raised)" aria-label="Nơi đăng">
        <DestinationSelector draft={draft} pages={pages} profiles={profiles} loading={loading} onChange={onChange} />
        {error && <p role="alert" className={ui.settingsError}>{error}</p>}
        <PublishPanel draft={draft} pages={pages} profiles={profiles} onChange={onChange} />
        <ManualDestinations draft={draft} profiles={profiles} onChange={onChange} onOpenService={onOpenService} />
      </aside>
      </div>
      </div>
    </section>
  );
}
