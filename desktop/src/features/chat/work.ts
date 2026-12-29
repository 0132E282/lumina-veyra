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

/** Bỏ dấu, hoa thường và dấu nối để “Jam Desino” khớp “jam-desino”. */
const words = (text: string) =>
  ` ${text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .join(' ')} `;

/** Project được nhắc tên trong câu; không nhắc hoặc nhắc nhiều project thì trả '' để không xếp nhầm. */
export function mentionedProject(projects: string[], text: string): string {
  const said = words(text);
  const found = projects.filter((name) => {
    const key = words(name);
    return key.trim().length >= 3 && said.includes(key);
  });
  return found.length === 1 ? found[0]! : '';
}
