// Kích hoạt việc “AI đảm nhận” khi app đang chạy: theo giờ hoặc khi có tin, mail mới.
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { sourceSnapshot } from '@/features/inbox/ai-sources';
import { perform } from './actions';
import { findSource, markSent, notify, NotSent, read, report, SENT_KEY, stamp, Waiting } from './actions/runtime';
import { isDue, missed } from './schedule';
import { loadWork, type Task, WORK_KEY } from './work';

/** Số lần gọi AI hoặc gửi hỏng tối đa cho một lượt, để không đốt token và không thử mãi. */
const MAX_ATTEMPTS = 3;

const OFFLINE = 'Lỗi: mất mạng nên đã dừng. App không tự chạy lại; hãy giao lại việc.';

let running = false;

async function reportFailure(task: Task, job: NonNullable<Task['ai']>, day: string, error: unknown) {
  let reason = error instanceof Error ? error.message : String(error);
  // Chờ kết nối hay quyền (chưa gọi AI) thì không tính; gửi không đi thì tính.
  // Rớt mạng giữa chừng cũng dừng hẳn.
  if (!navigator.onLine) {
    markSent(task.id, day);
    reason = OFFLINE;
  } else if (!(error instanceof Waiting) || error instanceof NotSent) {
    const key = `${task.id}:fail:${day}`;
    const attempts = Number(read(SENT_KEY)[key] ?? 0) + 1;
    markSent(key, String(attempts));
    // Bỏ lượt này; hôm sau (hoặc tin mới) mới thử lại.
    const last = job.kind === 'reply' ? findSource(job.to)?.last : null;
    if (attempts >= MAX_ATTEMPTS) {
      markSent(task.id, last ? stamp(last) : day);
      reason = `Lỗi: đã thử ${MAX_ATTEMPTS} lần không được. ${reason}`;
    }
  } else {
    // Chưa có quyền hoặc chưa kết nối: xếp hàng đợi, có lại thì gửi.
    markSent(`${task.id}:queued`, day);
    reason = `Trong hàng đợi: ${reason}`;
  }
  const fresh = report(task.id, reason);
  // Đang chờ và thử lại mỗi 30 giây: cùng một lý do chỉ báo một lần.
  if (fresh) await notify(`${task.id}:failed:${day}`, reason);
}

/** Việc hẹn một lần đã chạy xong thì bỏ khỏi danh sách; việc hỏng được giữ lại để xem lý do. */
function removeFinished(id: string, job: NonNullable<Task['ai']>) {
  if (!('when' in job) || !job.when.date) return;
  const work = loadWork(localStorage, WORK_KEY);
  localStorage.setItem(WORK_KEY, JSON.stringify({ ...work, tasks: work.tasks.filter((task) => task.id !== id) }));
  // Màn Công việc đang mở trong cùng cửa sổ đọc lại danh sách.
  window.dispatchEvent(new Event('storage'));
}

/** Đến hạn, hoặc còn chờ trong hàng đợi: việc một lần chờ đến khi gửi được, việc lặp chỉ chờ trong ngày. */
function runnable(id: string, when: Parameters<typeof isDue>[0], now: Date, sent: Record<string, string>) {
  const day = now.toDateString();
  const queued = sent[`${id}:queued`];
  return sent[id] !== day && (isDue(when, now) || queued === day || (!!when.date && !!queued));
}

/** Mất mạng: việc đến giờ bị dừng và báo lỗi, không tự chạy lại. */
async function reportOffline() {
  const now = new Date();
  const sent = read(SENT_KEY);
  const due = loadWork(localStorage, WORK_KEY).tasks.filter(
    ({ id, done, ai }) => !done && !!ai && 'when' in ai && sent[id] !== now.toDateString() && isDue(ai.when, now),
  );
  for (const task of due) {
    markSent(task.id, now.toDateString());
    report(task.id, OFFLINE);
    await notify(`${task.id}:offline:${now.toDateString()}`, `${task.title}: ${OFFLINE}`);
  }
}

async function tick() {
  if (running) return;
  if (!navigator.onLine) return reportOffline();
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
        if (!('when' in job) || runnable(task.id, job.when, now, sent)) {
          await perform(task, job, day, rows);
          removeFinished(task.id, job);
        } else if (missed(job.when, now) && !sent[task.id] && !sent[`${task.id}:queued`]) {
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
