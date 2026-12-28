// Workflow "Kích hoạt theo lịch → Báo cáo": đến giờ thì gửi danh sách công việc qua email, mỗi ngày một lần.
import { composeMail, mailCall } from '@/features/mail/mailStore';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { loadWorkflows } from './storage';
import type { Workflow } from './types';

const SENT_KEY = 'lumina.automations.reportSent';

/** Đã tới giờ của node Kích hoạt theo lịch trong ngày hôm nay. */
export function dueToday(workflow: Workflow, now: Date): boolean {
  return workflow.nodes.some((node) => {
    const match = node.kind === 'scheduleTrigger' && node.config?.when?.match(/(\d{1,2}):(\d{2})/);
    return !!match && now.getHours() * 60 + now.getMinutes() >= Number(match[1]) * 60 + Number(match[2]);
  });
}

const notify = (eventId: string, text: string) =>
  invoke('notifications_message', { accountId: 'automation', eventId, sender: 'Automation', text }).catch(() => {});

/** Cấu hình gửi của node Báo cáo; thiếu người nhận hoặc nội dung thì không gửi. */
export function reportConfig(workflow: Workflow) {
  const config = workflow.nodes.find((node) => node.kind === 'report' && node.config?.to)?.config;
  const to = config?.to?.trim() ?? '';
  const tasks = config?.tasks?.trim() ?? '';
  return /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to) && tasks
    ? { to, tasks, account: config?.accounts?.split(', ')[0] }
    : undefined;
}

export async function sendReport(workflow: Workflow, now = new Date()) {
  const config = reportConfig(workflow);
  if (!config) throw new Error('Node Báo cáo cần email người nhận và danh sách công việc.');
  const accounts = await mailCall<{ email: string }[]>('mail_accounts');
  const account = config.account ?? accounts[0]?.email;
  if (!account || !accounts.some((item) => item.email === account))
    throw new Error('Tài khoản mail để gửi chưa kết nối (Cài đặt → Mail).');
  await composeMail({
    account,
    to: [config.to],
    cc: [],
    bcc: [],
    subject: `Báo cáo công việc ngày ${now.toLocaleDateString('vi-VN')}`,
    text: config.tasks,
    html: '',
  });
}

async function tick() {
  const now = new Date();
  const today = now.toDateString();
  for (const workflow of loadWorkflows()) {
    if (workflow.enabled === false || !reportConfig(workflow) || !dueToday(workflow, now)) continue;
    const sent = JSON.parse(localStorage.getItem(SENT_KEY) ?? '{}') as Record<string, string>;
    if (sent[workflow.id] === today) continue;
    // Ghi trước khi gửi: lỗi giữa chừng có thể thư đã đi, nên không tự gửi lại.
    localStorage.setItem(SENT_KEY, JSON.stringify({ ...sent, [workflow.id]: today }));
    try {
      await sendReport(workflow, now);
      await notify(`report:${workflow.id}:${today}`, `Đã gửi báo cáo của “${workflow.name}”.`);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await notify(`report-failed:${workflow.id}:${today}`, `Chưa chắc đã gửi được báo cáo: ${reason}`);
    }
  }
}

/** Chạy khi app đang mở; trả về hàm dừng. */
export function watchReports(): () => void {
  if (!isTauri()) return () => {};
  const run = () => void tick().catch(() => {});
  run();
  const timer = window.setInterval(run, 60_000);
  return () => window.clearInterval(timer);
}
