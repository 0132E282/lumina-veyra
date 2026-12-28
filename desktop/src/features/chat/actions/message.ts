// Gửi tin theo lịch: AI soạn rồi gửi cho người đã chọn.
import type { Task } from '../work';
import { ask, deliver, markSent, target, today } from './runtime';
import { recipient, type Job } from './types';
import type { Action } from './types';

async function run(task: Task, job: Job<'message'>, day: string) {
  const open = target(job.to, job.toName);
  const text = await ask([
    'Soạn đúng một tin nhắn để gửi đi theo yêu cầu dưới đây. Chỉ trả về nội dung tin.',
    `Người nhận: ${open.name}. Hôm nay: ${today()}.`,
    `Yêu cầu: ${job.instruction}`,
  ]);
  if (!text) throw new Error('AI chưa trả về nội dung.');
  markSent(task.id, day);
  return deliver(job.to, task, job.toName, text);
}

export const messageAction: Action<'message'> = {
  create: ({ intent, source, instruction }) => ({
    kind: 'message',
    when: intent.when,
    instruction,
    ...recipient(source),
  }),
  run,
};
