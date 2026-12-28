// Công việc và project do bạn tự lên. Chỉ lưu trong Lumina trên máy này.
import type { AiJob } from './jobs';

export const WORK_KEY = 'lumina.work.v1';
export type Task = {
  id: string;
  title: string;
  project: string;
  mine: boolean;
  done: boolean;
  from: string;
  /** Có thì AI đảm nhận việc này; `done` nghĩa là tạm tắt. */
  ai?: AiJob;
};
export type Work = { projects: string[]; tasks: Task[] };

export function loadWork(store: Pick<Storage, 'getItem'>, key: string): Work {
  try {
    const value = JSON.parse(store.getItem(key) ?? 'null');
    if (Array.isArray(value?.projects) && Array.isArray(value?.tasks)) return value;
  } catch {
    /* Dữ liệu hỏng thì bắt đầu lại. */
  }
  return { projects: [], tasks: [] };
}
