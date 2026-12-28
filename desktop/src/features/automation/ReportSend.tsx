import { confirmDialog } from '@/shared/confirm';
import { useState } from 'react';
import { reportConfig, sendReport } from './dailyReport';
import { btn } from './styles';
import type { Workflow } from './types';

/** Gửi thử báo cáo ngay từ node Báo cáo, luôn hỏi lại trước khi gửi. */
export function ReportSend({ workflow }: { workflow: Workflow }) {
  const [status, setStatus] = useState('');
  const target = reportConfig(workflow);
  if (!target) return null;

  async function send() {
    if (!target || !(await confirmDialog(`Gửi báo cáo đến ${target.to}?\n\n${target.tasks}`))) return;
    setStatus('Đang gửi…');
    try {
      await sendReport(workflow);
      setStatus('Đã gửi.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error));
    }
  }

  return (
    <section className="grid gap-2 rounded-xl border border-(--line) p-4">
      <button className={btn + ' justify-self-start'} type="button" onClick={() => void send()}>
        Gửi ngay đến {target.to}
      </button>
      <p className="m-0 text-sm" role="status">
        {status}
      </p>
    </section>
  );
}
