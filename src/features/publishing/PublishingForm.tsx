import { Icon } from '@/components/Icon';
import { Select } from '@/components/Select';
import { ui } from '@/components/ui';
import { FacebookPagePublisher } from '@/features/publishing/FacebookPagePublisher';
import { FacebookGroupsHandoff } from '@/features/publishing/FacebookGroupsHandoff';
import { FacebookProfileHandoff } from '@/features/publishing/FacebookProfileHandoff';
import { LinkedInHandoff } from '@/features/publishing/LinkedInHandoff';
import { PublishingImages } from '@/features/publishing/PublishingImages';
import { PublishingVideos } from '@/features/publishing/PublishingVideos';
import { destinations, formatCount, infoOf, type Draft } from '@/features/publishing/publishingModel';
import { useId, useState, type MouseEvent } from 'react';

export function PublishingForm({
  draft,
  drafts,
  index,
  onBack,
  onChange,
  onDelete,
  onOpenService,
  onOpenAi,
}: {
  draft: Draft;
  drafts: Draft[];
  index: number;
  onBack: () => void;
  onChange: (changes: Partial<Draft>) => void;
  onDelete: () => void;
  onOpenService: (event: MouseEvent<HTMLAnchorElement>, service: string) => void;
  onOpenAi: () => void;
}) {
  const contentId = useId();
  const [publishTarget, setPublishTarget] = useState<HTMLDivElement | null>(null);
  const [sourceDraftId, setSourceDraftId] = useState('');
  const [linkInput, setLinkInput] = useState('');
  const [linkStatus, setLinkStatus] = useState('');
  const sourceDraft = drafts.find((item) => item.id === sourceDraftId && item.id !== draft.id);
  const isFacebook = draft.destination === 'profile' || draft.destination === 'group';
  const facebookSlot = draft.destination === 'group' ? draft.groupSlot || draft.profileSlot : draft.profileSlot || draft.groupSlot;
  const groupsEnabled = draft.groupEnabled ?? draft.destination === 'group';
  const info = infoOf(isFacebook ? 'profile' : draft.destination);
  const length = draft.text.length;
  const over = length > info.limit;
  return (
    <section
      className="flex w-full flex-col gap-5"
      aria-label={`Bài ${index + 1}`}
    >
      <header className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 sm:items-center sm:gap-3">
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
          <p className="mt-1 mb-0 text-[13px] leading-5 text-(--muted)">Thay đổi được giữ trong phiên làm việc.</p>
        </div>
        <div className="col-span-3 flex min-w-0 flex-wrap items-center justify-end gap-2 sm:col-span-1">
          <div ref={setPublishTarget} />
          <button
            type="button"
            className="inline-flex min-h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-(--line) bg-transparent px-3 text-[13px] font-semibold text-(--danger) hover:bg-(--danger)/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue)"
            aria-label={`Xóa Bài ${index + 1}`}
            onClick={onDelete}
          >
            <Icon name="trash" size={16} />
            Xóa bài
          </button>
        </div>
      </header>
      <div className="@container min-w-0">
      <div className="grid min-w-0 gap-5 @[900px]:grid-cols-[minmax(0,1fr)_minmax(20rem,24rem)] @[900px]:items-start">
      <section className="flex min-w-0 flex-col gap-4 rounded-xl border border-(--line) bg-(--surface) p-3.5 sm:p-5 dark:bg-(--raised)" aria-label="Nội dung bài đăng">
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
          {formatCount(length)} / {formatCount(info.limit)} ký tự{over ? ' — vượt giới hạn' : ''}
        </span>
        <span className="m-0 min-h-[1em]" role="status">
          {draft.status}
        </span>
      </div>
      </section>
      <aside className="flex min-w-0 flex-col gap-4 rounded-xl border border-(--line) bg-(--surface) p-3.5 sm:p-5 dark:bg-(--raised)" aria-label="Nơi đăng">
      <fieldset className="m-0 flex min-w-0 flex-wrap gap-2 border-0 p-0">
        <legend className={ui.label}>Đăng đến</legend>
        {destinations.filter((item) => item.id !== 'group').map((item) => (
          <label
            className="relative inline-flex min-h-9.5 flex-[1_1_calc(50%-8px)] cursor-pointer items-center gap-2 rounded-full border border-(--line) bg-(--surface) pr-3.5 pl-2.5 text-sm text-(--ink) hover:bg-(--raised) has-checked:border-(--blue) has-checked:bg-(--blue-soft) has-checked:font-semibold has-checked:text-(--blue) has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--blue) sm:flex-none dark:bg-(--raised)"
            key={item.id}
          >
            <input
              className="absolute inset-0 m-0 cursor-pointer opacity-0"
              type="radio"
              name={`destination-${draft.id}`}
              value={item.id}
              checked={item.id === 'profile' ? isFacebook : draft.destination === item.id}
              onChange={() => onChange({
                destination: item.id,
                status: 'Bản nháp',
                ...(draft.destination === 'group' ? { profileSlot: facebookSlot, groupSlot: facebookSlot, groupEnabled: groupsEnabled } : {}),
              })}
            />
            <span className={ui.badge} aria-hidden="true">
              {item.badge}
            </span>
            {item.title}
          </label>
        ))}
      </fieldset>
      <p className={ui.hint}>{draft.destination === 'group' ? 'Chọn nhóm và hoàn tất đăng bài thủ công trên Facebook.' : info.hint}</p>
      {draft.destination !== 'page' && <p className={ui.hint}>Đăng theo thời gian hiện chỉ hỗ trợ bài văn bản trên Facebook Page.</p>}
      {isFacebook && <>
        <fieldset className="m-0 flex flex-wrap gap-3 border-0 p-0">
          <legend className={ui.label}>Phương thức đăng Facebook</legend>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-(--ink)">
            <input type="radio" name={`facebook-method-${draft.id}`} checked={draft.destination === 'profile'} onChange={() => onChange({ destination: 'profile', profileSlot: facebookSlot, groupSlot: facebookSlot, groupEnabled: false })} />
            Trang cá nhân
          </label>
          <label className="flex cursor-pointer items-center gap-2 text-sm text-(--ink)">
            <input type="radio" name={`facebook-method-${draft.id}`} checked={draft.destination === 'group'} onChange={() => onChange({ destination: 'group', profileSlot: facebookSlot, groupSlot: facebookSlot, groupEnabled: true })} />
            Đăng lên nhóm
          </label>
        </fieldset>
        {draft.destination === 'profile' && <div className="grid gap-2">
          <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Liên kết chèn vào nội dung
            <input type="url" className={ui.input} value={linkInput} onChange={(event) => { setLinkInput(event.target.value); setLinkStatus(''); }} placeholder="https://example.com" />
          </label>
          <p className={ui.hint}>Liên kết được thêm vào văn bản; Facebook quyết định có hiển thị bản xem trước hay không.</p>
          <button type="button" className={`${ui.btnSecondary} w-fit`} disabled={!linkInput.trim()} onClick={() => {
            const link = linkInput.trim();
            try {
              const url = new URL(link);
              if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('invalid');
            } catch { setLinkStatus('Nhập liên kết http hoặc https hợp lệ, không chứa thông tin đăng nhập.'); return; }
            onChange({ text: draft.text ? `${draft.text}\n\n${link}` : link, status: 'Bản nháp' });
            setLinkInput('');
            setLinkStatus('Đã chèn liên kết vào nội dung.');
          }}>Chèn liên kết</button>
          {linkStatus && <p role="status" className={ui.hint}>{linkStatus}</p>}
        </div>}
        {draft.destination === 'profile' && <div className="grid gap-2">
          <label className="grid gap-1.5 text-[13px] font-semibold text-(--muted)">Dùng nội dung từ bài nháp trong phiên
            <Select value={sourceDraft?.id ?? ''} onChange={(event) => setSourceDraftId(event.target.value)}>
              <option value="">Chọn bài nháp</option>
              {drafts.map((item, itemIndex) => item.id !== draft.id && <option key={item.id} value={item.id}>Bài {itemIndex + 1} · {item.text.trim().replace(/\s+/g, ' ').slice(0, 50) || '(không có văn bản)'}</option>)}
            </Select>
          </label>
          <p className={ui.hint}>Chỉ sao chép văn bản; ảnh và video của bài nháp hiện tại được giữ nguyên và không được đăng tự động.</p>
          <button type="button" className={`${ui.btnSecondary} w-fit`} disabled={!sourceDraft?.text.trim()} onClick={() => {
            if (!sourceDraft || !sourceDraft.text.trim()) return;
            if (draft.text && draft.text !== sourceDraft.text && !window.confirm('Thay nội dung văn bản hiện tại bằng nội dung bài nháp đã chọn?')) return;
            onChange({ text: sourceDraft.text, status: 'Bản nháp' });
          }}>Dùng nội dung bài nháp</button>
        </div>}
        <FacebookProfileHandoff key={`profile-${draft.id}`} actionTarget={publishTarget} slot={facebookSlot} onChange={(slot) => onChange({ profileSlot: slot, groupSlot: slot, groupSelectedIds: slot === facebookSlot ? draft.groupSelectedIds : [] })} message={draft.text} hasMedia={draft.images.length > 0 || draft.videos.length > 0} showPersonalPublish={draft.destination === 'profile'}>
        {draft.destination === 'group' && <FacebookGroupsHandoff key={`groups-${draft.id}`} message={draft.text} hasMedia={draft.images.length > 0 || draft.videos.length > 0} slot={facebookSlot} onSlotChange={(slot) => onChange({ profileSlot: slot, groupSlot: slot, groupSelectedIds: slot === facebookSlot ? draft.groupSelectedIds : [] })} hideAccount selectedIds={draft.groupSelectedIds ?? []} onSelectedIdsChange={(groupSelectedIds) => onChange({ groupSelectedIds })} />}
        </FacebookProfileHandoff>
      </>}
      {draft.destination === 'linkedin' && <LinkedInHandoff key={draft.id} accountId={draft.linkedinId} onChange={(linkedinId) => onChange({ linkedinId })} />}
      <div className="flex flex-wrap gap-2.5">
        {draft.destination === 'linkedin' && (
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
      {draft.destination === 'page' && (
        <FacebookPagePublisher key={draft.id} actionTarget={publishTarget} message={draft.text} hasImages={draft.images.length > 0} hasVideos={draft.videos.length > 0} pageId={draft.pageId} onPageChange={(pageId) => onChange({ pageId })} mode={draft.pagePublishMode ?? 'now'} wallTime={draft.pageScheduledTime ?? ''} onScheduleChange={(pagePublishMode, pageScheduledTime) => onChange({ pagePublishMode, pageScheduledTime })} />
      )}
      </aside>
      </div>
      </div>
    </section>
  );
}
