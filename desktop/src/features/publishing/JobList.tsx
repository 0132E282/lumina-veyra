import { confirmDialog } from '@/shared/confirm';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { invoke } from '@/shared/cliBridge';
import { errorText, type Job, type JobTarget, type TargetState } from '@/features/publishing/api';
import { useState } from 'react';

export const stateBadges: Record<TargetState, [string, string]> = {
  queued: ['Đã hẹn (Lumina)', 'bg-(--blue-soft) text-(--blue)'],
  sending: ['Đang gửi', 'bg-(--blue-soft) text-(--blue)'],
  published: ['Đã đăng', 'bg-green-500/10 text-green-700 dark:text-green-400'],
  scheduled: ['Đã hẹn (Facebook)', 'bg-green-500/10 text-green-700 dark:text-green-400'],
  unknown: ['Chưa rõ kết quả', 'bg-amber-500/15 text-amber-700 dark:text-amber-400'],
  failed: ['Không đăng được', 'bg-(--danger)/10 text-(--danger)'],
  missed: ['Lỡ giờ', 'bg-amber-500/15 text-amber-700 dark:text-amber-400'],
  cancelled: ['Đã hủy', 'bg-(--line)/50 text-(--muted)'],
  manual: ['Tự đăng', 'bg-(--line)/50 text-(--muted)'],
};
const smallButton = `${ui.btnSecondaryTone} min-h-8 cursor-pointer rounded-lg px-2.5 text-[13px] font-semibold disabled:cursor-not-allowed`;

function visibleTargets(job: Job, accountKey: string) {
  return job.targets.filter((target) => !accountKey || target.key === accountKey);
}

function jobSelection(jobs: Job[], accountKey: string, picked: string[]) {
  const shown = accountKey ? jobs.filter((job) => job.targets.some((target) => target.key === accountKey)) : jobs;
  // Lượt đang gửi hoặc còn hẹn giờ chưa xóa được.
  const removable = new Set(
    shown.flatMap((job) =>
      job.targets.some((target) => target.state === 'sending' || target.state === 'queued') ? [] : [job.id],
    ),
  );
  const selected = picked.filter((id) => removable.has(id));
  const selectedIds = new Set(selected);
  return { shown, removable, selected, selectedIds };
}

export function JobList({
  jobs,
  onChanged,
  accountKey = '',
}: {
  jobs: Job[];
  onChanged: () => void;
  accountKey?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  async function confirmAndRun(question: string, fallback: string, work: () => Promise<unknown>) {
    if (busy || !(await confirmDialog(question))) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (reason: unknown) {
      setError(errorText(reason, fallback));
    } finally {
      setBusy(false);
      onChanged();
    }
  }
  const runTargetCommand = (command: string, args: Record<string, unknown>, question: string) =>
    confirmAndRun(question, 'Không thực hiện được thao tác.', () => invoke(command, args));
  // Xóa hàng loạt chỉ trong các lượt đang hiển thị, và chỉ xóa lịch sử trong Lumina.
  async function deleteJobs(ids: string[]) {
    if (!ids.length) return;
    const question = `Xóa ${ids.length} lượt khỏi lịch sử trong Lumina? Bài đã đăng trên mạng xã hội không bị xóa.`;
    await confirmAndRun(question, 'Không xóa được.', async () => {
      try {
        for (const jobId of ids) await invoke('publishing_delete', { jobId });
      } finally {
        setPicked([]);
      }
    });
  }
  const targetActions = (job: Job, target: JobTarget) => {
    const args = { jobId: job.id, targetId: target.id };
    if (target.state === 'queued')
      return (
        <button
          type="button"
          className={smallButton}
          disabled={busy}
          onClick={() => void runTargetCommand('publishing_cancel', args, `Hủy lịch đăng tới ${target.label}?`)}
        >
          Hủy lịch
        </button>
      );
    if (target.state === 'missed')
      return (
        <button
          type="button"
          className={smallButton}
          disabled={busy}
          onClick={() =>
            void runTargetCommand(
              'publishing_run_missed',
              args,
              `Đã lỡ giờ hẹn. Đăng ngay bây giờ tới ${target.label}?`,
            )
          }
        >
          Đăng ngay
        </button>
      );
    if (target.state === 'unknown')
      return (
        <>
          <button
            type="button"
            className={smallButton}
            disabled={busy}
            onClick={() =>
              void runTargetCommand(
                'publishing_acknowledge',
                { ...args, published: true },
                `Bạn đã kiểm tra ${target.label} và thấy bài ĐÃ được đăng?`,
              )
            }
          >
            Đã kiểm tra: đã đăng
          </button>
          <button
            type="button"
            className={smallButton}
            disabled={busy}
            onClick={() =>
              void runTargetCommand(
                'publishing_acknowledge',
                args,
                `Bạn đã kiểm tra ${target.label} và chắc chắn bài CHƯA được đăng? Đăng lại khi bài đã có sẽ tạo bài trùng.`,
              )
            }
          >
            Đã kiểm tra: chưa đăng
          </button>
        </>
      );
    return null;
  };
  const { shown, removable, selected, selectedIds } = jobSelection(jobs, accountKey, picked);
  const allSelected = removable.size > 0 && selected.length === removable.size;
  return (
    <div className="grid min-w-0 gap-2.5">
      {error && (
        <p role="alert" className={ui.settingsError}>
          {error}
        </p>
      )}
      {removable.size > 0 && (
        <div className="flex min-h-9 flex-wrap items-center gap-3 px-3">
          <label className="inline-flex cursor-pointer items-center gap-3 text-[13px] font-semibold text-(--muted)">
            <input
              type="checkbox"
              className="size-4"
              checked={allSelected}
              disabled={busy}
              onChange={() => setPicked(allSelected ? [] : [...removable])}
            />
            {selected.length ? `Đã chọn ${selected.length}` : 'Chọn tất cả'}
          </label>
          {selected.length > 0 && (
            <button
              type="button"
              className={`${smallButton} inline-flex items-center gap-1.5 text-(--danger)!`}
              disabled={busy}
              onClick={() => void deleteJobs(selected)}
            >
              <Icon name="trash" size={14} />
              Xóa đã chọn
            </button>
          )}
        </div>
      )}
      {shown.map((job) => (
        <article
          key={job.id}
          aria-label="Lượt đăng"
          className={`flex min-w-0 items-start gap-3 rounded-xl border p-3 ${selectedIds.has(job.id) ? 'border-(--blue) bg-(--blue-soft)' : 'border-(--line) bg-(--surface) dark:bg-(--raised)'}`}
        >
          <input
            type="checkbox"
            className="mt-0.5 size-4 shrink-0 disabled:opacity-30"
            aria-label={`Chọn lượt đăng ${job.message.slice(0, 60)}`}
            checked={selectedIds.has(job.id)}
            disabled={busy || !removable.has(job.id)}
            onChange={(event) =>
              setPicked(event.target.checked ? [...selected, job.id] : selected.filter((id) => id !== job.id))
            }
          />
          <div className="grid min-w-0 flex-1 gap-2">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <p className="m-0 min-w-0 flex-1 truncate text-sm text-(--ink)">
                {job.message.trim() || job.media.map((item) => item.name).join(', ')}
              </p>
              <span className={ui.hint}>
                {job.scheduledAt
                  ? `Hẹn ${new Date(job.scheduledAt * 1000).toLocaleString('vi-VN')}`
                  : new Date(job.createdAt * 1000).toLocaleString('vi-VN')}
              </span>
            </header>
            <ul className="m-0 grid list-none gap-2 p-0">
              {visibleTargets(job, accountKey).map((target) => (
                <li key={target.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 font-semibold text-(--ink) [overflow-wrap:anywhere]">{target.label}</span>
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${stateBadges[target.state][1]}`}>
                    {stateBadges[target.state][0]}
                  </span>
                  {targetActions(job, target)}
                  <span className={`${ui.hint} basis-full [overflow-wrap:anywhere]`}>
                    {target.detail}
                    {target.postId ? ` Mã bài: ${target.postId}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <button
            type="button"
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-(--muted) hover:bg-(--danger)/10 hover:text-(--danger) disabled:cursor-not-allowed disabled:opacity-30"
            aria-label="Xóa khỏi lịch sử"
            title={removable.has(job.id) ? 'Xóa khỏi lịch sử' : 'Hủy lịch hoặc chờ gửi xong trước khi xóa'}
            disabled={busy || !removable.has(job.id)}
            onClick={() => void deleteJobs([job.id])}
          >
            <Icon name="trash" size={16} />
          </button>
        </article>
      ))}
    </div>
  );
}
