import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { FacebookPagePublisher } from '@/features/publishing/FacebookPagePublisher';
import { destinations, formatCount, infoOf, type Draft } from '@/features/publishing/publishingModel';
import type { MouseEvent } from 'react';

export function PublishingForm({
  draft,
  index,
  onBack,
  onChange,
  onCopy,
  onDelete,
  onOpenService,
}: {
  draft: Draft;
  index: number;
  onBack: () => void;
  onChange: (changes: Partial<Draft>) => void;
  onCopy: () => void;
  onDelete: () => void;
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
}) {
  const info = infoOf(draft.destination);
  const length = draft.text.length;
  const over = length > info.limit;
  return (
    <section
      className="flex flex-col gap-4 rounded-xl border border-(--line) bg-(--surface) p-3.5 sm:p-5 dark:bg-(--raised)"
      aria-label={`Bài ${index + 1}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            className={`${ui.btnSecondary} inline-flex items-center justify-center gap-2 no-underline`}
            onClick={onBack}
          >
            ← Danh sách
          </button>
          <h2 className="m-0 text-lg">Bài {index + 1}</h2>
        </div>
        <button
          type="button"
          className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-(--line) bg-transparent px-3 text-[13px] font-semibold text-(--danger) hover:bg-(--danger)/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)"
          aria-label={`Xóa Bài ${index + 1}`}
          onClick={onDelete}
        >
          <Icon name="trash" size={16} />
          Xóa bài
        </button>
      </div>
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className={ui.label}>Đăng đến</legend>
        {destinations.map((item) => (
          <label
            className="relative inline-flex min-h-9.5 flex-[1_1_calc(50%-8px)] cursor-pointer items-center gap-2 rounded-full border border-(--line) bg-(--surface) pr-3.5 pl-2.5 text-sm text-(--ink) hover:bg-(--raised) has-checked:border-(--blue) has-checked:bg-(--blue-soft) has-checked:font-semibold has-checked:text-(--blue) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--blue) sm:flex-none dark:bg-(--raised)"
            key={item.id}
          >
            <input
              className="absolute inset-0 m-0 cursor-pointer opacity-0"
              type="radio"
              name={`destination-${draft.id}`}
              value={item.id}
              checked={draft.destination === item.id}
              onChange={() => onChange({ destination: item.id, status: 'Bản nháp' })}
            />
            <span className={ui.badge} aria-hidden="true">
              {item.badge}
            </span>
            {item.title}
          </label>
        ))}
      </fieldset>
      <p className={ui.hint}>{info.hint}</p>
      <label className="flex flex-col">
        <span className={ui.label}>Nội dung</span>
        <textarea
          className="box-border min-h-40 w-full resize-y rounded-[10px] border border-(--line) bg-(--surface) px-3.5 py-3 text-[15px] leading-[1.55] text-(--ink) aria-invalid:border-(--danger) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) dark:bg-(--raised)"
          value={draft.text}
          onChange={(event) => onChange({ text: event.target.value, status: 'Bản nháp' })}
          placeholder="Viết nội dung của bạn…"
          aria-invalid={over}
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-3 text-[13px] text-(--muted)">
        <span className={over ? 'font-semibold text-(--danger)' : undefined}>
          {formatCount(length)} / {formatCount(info.limit)} ký tự{over ? ' — vượt giới hạn' : ''}
        </span>
        <span className="m-0 min-h-[1em]" role="status">
          {draft.status}
        </span>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          className={`${ui.button} ${ui.btnPrimaryTone} ${ui.buttonBlock}`}
          type="button"
          disabled={!draft.text.trim()}
          onClick={onCopy}
        >
          <Icon name="copy" size={16} />
          Sao chép nội dung
        </button>
        {draft.destination !== 'page' && (
          <a
            className={`${ui.btnSecondary} ${ui.buttonBlock} inline-flex items-center justify-center gap-2 no-underline`}
            href={info.url}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => onOpenService(event, info.service)}
          >
            Mở {info.serviceLabel}
            <Icon name="popout" size={16} />
          </a>
        )}
      </div>
      {draft.destination === 'page' && <FacebookPagePublisher message={draft.text} />}
    </section>
  );
}
