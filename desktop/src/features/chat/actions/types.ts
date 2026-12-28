import type { Source } from '@/features/inbox/ai-sources';
import type { AiJob, Intent } from '../jobs';
import type { Task } from '../work';
import { sendBlocked } from './runtime';

export type Kind = AiJob['kind'];
export type Job<K extends Kind> = Extract<AiJob, { kind: K }>;
/** Lệnh đã hiểu của đúng loại việc đó. */
export type IntentOf<K extends Kind, I = Intent> = I extends { kind: infer U } ? (K extends U ? I : never) : never;

/** Một hành động: cách tạo việc từ lệnh và cách chạy. `create` ném Error kèm lý do nếu không giao được. */
export type Action<K extends Kind> = {
  create(context: { intent: IntentOf<K>; source: Source | undefined; instruction: string }): Job<K> | Promise<Job<K>>;
  run(task: Task, job: Job<K>, day: string, rows: Source[]): Promise<unknown>;
};

/** Người nhận cho việc gửi tin: phải chọn được, có quyền và kênh gửi được. */
export function recipient(source: Source | undefined) {
  if (!source) throw new Error('Hãy chọn người bằng @.');
  const blocked = sendBlocked(source);
  if (blocked) throw new Error(blocked);
  if (!source.send) throw new Error(`Chỉ tự gửi qua Zalo và Messenger đang kết nối, không phải “${source.owner}”.`);
  return { to: source.id, toName: source.name };
}
