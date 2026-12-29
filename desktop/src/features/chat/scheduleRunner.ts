// Kích hoạt việc “AI đảm nhận” khi app đang chạy: theo giờ hoặc khi có tin, mail mới.
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { sourceSnapshot } from '@/features/inbox/ai-sources';
import { perform } from './actions';
import { findSource, markSent, notify, read, report, SENT_KEY, stamp, Waiting } from './actions/runtime';
import { isDue, missed } from './schedule';
import { loadWork, type Task, WORK_KEY } from './work';

/** Số lần gọi AI hỏng tối đa cho một lượt, để không đốt token. */
const MAX_ATTEMPTS = 3;

let running = false;

async function reportFailure(task: Task, job: NonNullable<Task['ai']>, day: string, error: unknown) {
  const reason = error instanceof Error ? error.message : String(error);
  report(task.id, reason);
  if (!(error instanceof Waiting)) {
    const key = `${task.id}:fail:${day}`;
    const attempts = Number(read(SENT_KEY)[key] ?? 0) + 1;
    markSent(key, String(attempts));
    // Bỏ lượt này; hôm sau (hoặc tin mới) mới thử lại.
    const last = job.kind === 'reply' ? findSource(job.to)?.last : null;
    if (attempts >= MAX_ATTEMPTS) markSent(task.id, last ? stamp(last) : day);
  }
  await notify(`${task.id}:failed:${day}`, reason);
}

async function tick() {
  if (running) return;
  running = true;
  try {
    const now = new Date();
    const day = now.toDateString();
    const tasks = loadWork(localStorage, WORK_KEY).tasks.filter(
      (task): task is Task & { ai: NonNullable<Task['ai']> } => !!task.ai && !task.done,
    );
    if (!tasks.length) return;
    // Đọc hộp thư một lần cho cả nhịp.
    const rows = sourceSnapshot()?.() ?? [];
    const sent = read(SENT_KEY);
    for (const task of tasks) {
      const job = task.ai;
      try {
        // Việc theo sự kiện kiểm tra mỗi nhịp; việc theo giờ chỉ chạy khi đến hạn, mỗi ngày một lần.
        if (!('when' in job) || (sent[task.id] !== day && isDue(job.when, now))) await perform(task, job, day, rows);
        else if (missed(job.when, now) && !sent[task.id]) {
          markSent(task.id, day);
          report(task.id, 'Đã lỡ giờ nên không chạy. Hãy giao lại nếu còn cần.');
          await notify(`${task.id}:missed`, `Lỡ giờ: ${task.title}`);
        }
      } catch (error) {
        await reportFailure(task, job, day, error);
      }
    }
  } finally {
    running = false;
  }
}

/** Trả về hàm dừng. */
export function watchSchedules(): () => void {
  // Chỉ cửa sổ chính chạy, để cửa sổ phụ không gửi trùng.
  if (!isTauri() || getCurrentWindow().label !== 'main') return () => {};
  const check = () => void tick().catch(() => {});
  const timer = window.setInterval(check, 30_000);
  return () => window.clearInterval(timer);
}
