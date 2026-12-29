import { ui } from '@/components/ui';
import { usePublishingJobs, type Job } from '@/features/publishing/api';
import { stateBadges } from '@/features/publishing/JobList';
import { type Reminder } from '@/features/inbox/reminderStore';
import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';

/** Bài đăng hẹn giờ đọc từ lịch sử đăng của Lumina CLI. Lịch chỉ hiển thị; hủy hoặc đăng lại làm ở trang Nội dung. */
const PREFIX = 'post:';

const postText = (job: Job) => job.message.trim() || job.media[0]?.name || 'Bài đăng';
const isWaiting = (job: Job) => job.targets.some((target) => target.state === 'queued');
const isActive = (job: Job) => job.targets.some((target) => target.state !== 'cancelled');

function toEntry(job: Job, at: number): Reminder {
  return {
    id: PREFIX + job.id,
    scope: PREFIX,
    account: '',
    name: job.targets.map((target) => target.label).join(', '),
    text: postText(job),
    at,
    done: !isWaiting(job),
  };
}

export function useScheduledPosts() {
  const { jobs, error } = usePublishingJobs();
  return useMemo(() => {
    const byEntry = new Map<string, Job>();
    const entries: Reminder[] = [];
    for (const job of jobs) {
      if (job.scheduledAt === null || !isActive(job)) continue;
      const entry = toEntry(job, job.scheduledAt * 1000);
      byEntry.set(entry.id, job);
      entries.push(entry);
    }
    return { entries, byEntry, error };
  }, [jobs, error]);
}

export function PostTargets({ job }: { job: Job }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
      {job.targets.map((target) => {
        const [label, tone] = stateBadges[target.state];
        return (
          <li key={target.id} className="flex min-w-0 items-center justify-between gap-2 text-[13px]">
            <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap" title={target.detail}>
              {target.label}
            </span>
            <em className={'flex-none rounded-full px-2 py-px text-[12px] font-semibold not-italic ' + tone}>
              {label}
            </em>
          </li>
        );
      })}
    </ul>
  );
}

export function PostDetail({
  job,
  at,
  close,
  onGoContent,
}: {
  job: Job;
  at: number;
  close: () => void;
  onGoContent: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={dialog}
      className={ui.dialog + ' w-[min(440px,calc(100%_-_32px))]!'}
      onCancel={close}
      onClose={close}
      aria-labelledby="calendar-post-title"
    >
      <h2 id="calendar-post-title">Bài đăng hẹn giờ</h2>
      <p className="m-0 mb-2 text-[15px] [overflow-wrap:anywhere] whitespace-pre-wrap">{postText(job)}</p>
      <p className="m-0 mb-3 text-[13px] text-[var(--muted,#667085)]">
        {new Date(at).toLocaleString('vi-VN', { dateStyle: 'full', timeStyle: 'short' })}
      </p>
      <PostTargets job={job} />
      <div className={ui.dialogActions + ' mt-4 flex-wrap gap-2'}>
        <button type="button" className={ui.btnSecondary} onClick={onGoContent}>
          Đi tới trang Nội dung
        </button>
        <button type="button" className={ui.btnPrimary} onClick={() => dialog.current?.close()}>
          Đóng
        </button>
      </div>
    </dialog>,
    document.body,
  );
}
