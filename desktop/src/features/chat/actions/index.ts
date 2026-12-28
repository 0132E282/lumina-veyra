// Registry: thêm hành động = một file trong thư mục này, một dòng ở đây và một mục trong catalog.ts.
import type { Task } from '../work';
import { checkAction } from './check';
import { mailAction } from './mail';
import { messageAction } from './message';
import { postAction } from './post';
import { replyAction } from './reply';
import type { Source } from '@/features/inbox/ai-sources';
import type { Action, Job, Kind } from './types';
import { watchAction } from './watch';

const ACTIONS: { [K in Kind]: Action<K> } = {
  message: messageAction,
  reply: replyAction,
  watch: watchAction,
  check: checkAction,
  mail: mailAction,
  post: postAction,
};

export const actionFor = <K extends Kind>(kind: K) => ACTIONS[kind] as unknown as Action<K>;
export const perform = <K extends Kind>(task: Task, job: Job<K>, day: string, rows: Source[]) =>
  actionFor(job.kind as K).run(task, job, day, rows);
