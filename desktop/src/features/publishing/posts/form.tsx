import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { PublishingImages } from '@/features/publishing/images';
import { PublishingVideos } from '@/features/publishing/videos';
import { formatCount, type Draft } from '@/features/publishing/form/model';
import { useId } from 'react';

export function PostEditor({
  draft,
  limit,
  onChange,
  onOpenAi,
}: {
  draft: Draft;
  limit: number;
  onChange: (changes: Partial<Draft>) => void;
  onOpenAi: () => void;
}) {
  const contentId = useId();
  const length = draft.text.length;
  const over = length > limit;

  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor={contentId} className={ui.label}>Nội dung</label>
          <button type="button" className={`${ui.btnSecondary} inline-flex items-center gap-2`} onClick={onOpenAi}><Icon name="ai" size={16} />Nhờ AI soạn bài</button>
        </div>
        <textarea
          id={contentId}
          className="box-border min-h-56 w-full resize-y rounded-[10px] border border-(--line) bg-(--surface) px-3.5 py-3 text-[15px] leading-[1.55] text-(--ink) aria-invalid:border-(--danger) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) dark:bg-(--raised)"
          value={draft.text}
          onChange={(event) => onChange({ text: event.target.value, status: 'Bản nháp' })}
          placeholder="Viết nội dung của bạn…"
          aria-invalid={over}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <PublishingImages images={draft.images} onChange={(images) => onChange({ images, status: 'Bản nháp' })} />
        <PublishingVideos videos={draft.videos} onChange={(videos) => onChange({ videos, status: 'Bản nháp' })} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-(--muted)">
        <span className={over ? 'font-semibold text-(--danger)' : undefined}>
          {formatCount(length)} / {formatCount(limit)} ký tự{over ? ' — vượt giới hạn' : ''}
        </span>
        <span className="m-0 min-h-[1em]" role="status">
          {draft.status}
        </span>
      </div>
    </>
  );
}
