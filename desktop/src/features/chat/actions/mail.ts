// Soạn nháp hoặc soạn và gửi mail theo lịch.
import { invoke } from '@/shared/cliBridge';
import { appConfig } from '@/shared/config';
import { readIdentities } from '@/features/settings/ai-account';
import type { Task } from '../work';
import { ask, markSent, notify, report, stillOn, today } from './runtime';
import type { Job } from './types';
import type { Action } from './types';

async function run(task: Task, job: Job<'mail'>, day: string) {
  const raw = await ask([
    'Soạn một email theo yêu cầu. Dòng đầu là “Tiêu đề: …”, sau đó một dòng trống rồi nội dung. Không lời dẫn.',
    `Người nhận: ${job.email}. Hôm nay: ${today()}.`,
    `Yêu cầu: ${job.instruction}`,
  ]);
  const match = raw.match(/^\s*Tiêu đề:\s*(.+)\n+([\s\S]+)$/i);
  if (!match) throw new Error('AI chưa soạn đúng dạng thư.');
  const [subject, text] = [match[1]!.trim().slice(0, 200), match[2]!.trim()];
  markSent(task.id, day);
  if (job.send) stillOn(task.id);
  if (!job.send) {
    report(task.id, `Bản nháp gửi ${job.email}\n${subject}\n\n${text}`);
    return notify(`${task.id}:${day}`, `Đã soạn thư “${subject}”, xem ở Công việc.`);
  }
  await invoke('mail_compose', {
    account: job.from,
    to: [job.email],
    cc: [],
    bcc: [],
    subject,
    text,
    html: null,
    attachments: null,
  });
  report(task.id, `Đã gửi ${job.email}\n${subject}\n\n${text}`);
  return notify(`${task.id}:${day}`, `Đã gửi thư “${subject}” cho ${job.email}.`);
}

export const mailAction: Action<'mail'> = {
  async create({ intent, instruction }) {
    const accounts = ((await invoke<{ email: string }[]>('mail_accounts')) ?? []).map((item) => item.email);
    if (!accounts.length) throw new Error('Chưa kết nối tài khoản mail.');
    // Không nêu hộp thư gửi thì dùng hộp thư của AI, nếu đã kết nối.
    const chosen = readIdentities(localStorage).gmail?.name;
    const own =
      accounts.find((email) => email === chosen) ?? accounts.find((email) => email === appConfig.mail.aiAccount);
    const from =
      accounts.find((email) => intent.emails.includes(email)) ?? own ?? (accounts.length === 1 ? accounts[0] : null);
    const email = intent.emails.find((item) => item !== from);
    if (!from || !email) throw new Error('Ghi rõ email gửi và email nhận.');
    return { kind: 'mail', when: intent.when, from, email, send: intent.send, instruction };
  },
  run,
};
