// Gửi tin theo lịch: AI soạn rồi gửi cho người đã chọn.
import type { Task } from '../work';
import { ask, deliver, markSent, read, remember, target, today, Waiting } from './runtime';
import { recipient, type Job } from './types';
import type { Action } from './types';

const HISTORY_KEY = 'lumina.work.history';

async function run(task: Task, job: Job<'message'>, day: string) {
  const open = target(job.to, job.toName);
  // Giữ các câu đã gửi của việc này để mỗi lần soạn một câu khác.
  const history = read(HISTORY_KEY)[task.id] ?? '';
  // Câu cứng thì gửi luôn; còn lại mới gọi AI soạn.
  const compose = () => ask(
    [
      'Soạn đúng một tin nhắn để gửi đi theo yêu cầu dưới đây. Chỉ trả về nội dung tin.',
      `Người nhận: ${open.name}. Hôm nay: ${today()}.`,
      `Yêu cầu: ${job.instruction}`,
      history && `Đã gửi các câu sau, không lặp lại hay viết gần giống:\n${history}`,
    ].filter(Boolean),
  );
  const text = job.text || (await compose());
  if (!text) throw new Error('AI chưa trả về nội dung.');
  markSent(task.id, day);
  await deliver(job.to, task, job.toName, text).catch((error) => {
    // Chưa đi thì bỏ đánh dấu, để nhịp sau tự gửi lại.
    if (error instanceof Waiting) markSent(task.id, '');
    throw error;
  });
  remember(task.id, [...history.split('\n'), text.replace(/\s+/g, ' ')].filter(Boolean).slice(-60).join('\n'));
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
