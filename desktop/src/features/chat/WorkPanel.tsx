import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { useEffect, useState } from 'react';
import { sourceSnapshot, type Source } from '@/features/inbox/ai-sources';
import type { AiJob } from './jobs';
import { info } from './catalog';
import { firstRun, missed } from './schedule';
import { toggle } from '@/features/inbox/AccountChatSettings';
import { REPORT_EVENT, reports, sendBlocked } from './actions/runtime';
import type { Task, Work } from './work';

/** Lý do việc này chưa chạy được, hiện ngay dưới việc. */
function blocked(job: AiJob, rows: Map<string, Source>) {
  if (job.kind !== 'message' && job.kind !== 'reply') return;
  const source = rows.get(job.to);
  if (!source) return `Chưa thấy “${job.toName}”: hãy kết nối và chọn tài khoản đó trong Hộp thư.`;
  return sendBlocked(source);
}

const chip = 'rounded-full border border-(--line) px-2.5 py-0.5 text-(--muted)';
const action =
  'flex min-h-10 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] border border-(--line) bg-transparent px-5 py-2 text-sm font-medium text-(--ink) hover:bg-(--soft)';
const icon = 'cursor-pointer border-0 bg-transparent p-1 text-(--muted)';

const field =
  'w-full rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2.5 text-sm leading-relaxed font-normal text-(--ink) outline-none focus:border-(--blue)';
const fieldLabel = 'flex flex-col gap-1.5 text-[13px] font-semibold text-(--muted)';

/** Sửa tên, mô tả, prompt và giờ chạy của một việc đã giao. */
function EditRules({
  task,
  job,
  onSave,
  onCancel,
}: {
  task: { title: string };
  job: AiJob;
  onSave: (next: AiJob, title: string) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(task.title);
  const [description, setDescription] = useState(job.description ?? '');
  const [instruction, setInstruction] = useState(job.instruction);
  const [time, setTime] = useState('when' in job ? job.when.time : '');
  const conditional = job.kind === 'reply' || job.kind === 'watch';
  const [keyword, setKeyword] = useState(conditional ? (job.keyword ?? '') : '');
  return (
    <form
      className="mt-3 flex flex-col gap-4 rounded-xl bg-(--soft) p-4"
      onSubmit={(event) => {
        event.preventDefault();
        const text = instruction.trim().slice(0, 2000);
        if (!text || ('when' in job && !time)) return;
        const name = title.trim().slice(0, 200) || text.split('\n')[0]!.slice(0, 200);
        const base = { instruction: text, description: description.trim().slice(0, 300) };
        if (job.kind === 'reply' || job.kind === 'watch') {
          const { keyword: previousKeyword, ...rest } = job;
          const nextKeyword = keyword.trim().slice(0, 80);
          onSave({ ...rest, ...base, ...(nextKeyword && { keyword: nextKeyword }) }, name);
        } else onSave({ ...job, ...base, when: { ...job.when, time } }, name);
      }}
    >
      <label className={fieldLabel}>
        Tiêu đề
        <input className={field} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <label className={fieldLabel}>
        Mô tả
        <textarea
          className={field + ' resize-y'}
          rows={2}
          placeholder="Việc này làm gì"
          value={description}
          maxLength={300}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      <label className={fieldLabel}>
        Prompt
        <textarea
          className={field + ' min-h-44 resize-y'}
          placeholder={'Mục tiêu: …\nCách làm: …\nTránh: …'}
          value={instruction}
          maxLength={2000}
          onChange={(event) => setInstruction(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {conditional && (
          <input
            className="min-w-0 rounded-lg border border-(--line) bg-(--surface) px-2 py-1 text-sm text-(--ink)"
            aria-label="Chỉ khi nội dung chứa"
            placeholder="Chỉ khi chứa… (để trống: mọi tin)"
            value={keyword}
            maxLength={80}
            onChange={(event) => setKeyword(event.target.value)}
          />
        )}
        {'when' in job && (
          <label className="flex items-center gap-2 text-[13px] font-semibold text-(--muted)">
            Giờ chạy
            <input
              type="time"
              className="rounded-[10px] border border-(--line) bg-(--surface) px-3 py-2 text-sm font-normal text-(--ink)"
              value={time}
              onChange={(event) => setTime(event.target.value)}
            />
          </label>
        )}
        <span className="flex-1" />
        <button className={ui.btnSecondary} type="button" onClick={onCancel}>
          Hủy
        </button>
        <button className={ui.btnPrimary} type="submit">
          Lưu
        </button>
      </div>
    </form>
  );
}

function nextRunText(job: AiJob, done: boolean) {
  return !done && 'when' in job && !missed(job.when, new Date())
    ? `Lần tới ${firstRun(job.when, new Date())} lúc ${job.when.time}`
    : '';
}

function scheduledTasks(tasks: Task[]) {
  return tasks
    .filter((task): task is Task & { ai: AiJob } => !!task.ai)
    .sort((a, b) => Number(a.done) - Number(b.done));
}

export function WorkPanel({
  work,
  onSave: save,
  onShowHistory,
}: {
  work: Work;
  onSave: (next: Work) => void;
  onShowHistory?: () => void;
}) {
  const [, refresh] = useState(0);
  const [editing, setEditing] = useState('');
  useEffect(() => {
    const update = () => refresh((value) => value + 1);
    window.addEventListener(REPORT_EVENT, update);
    return () => window.removeEventListener(REPORT_EVENT, update);
  }, []);
  const results = reports();
  // Dựng danh sách hội thoại một lần cho cả trang.
  const rows = new Map((sourceSnapshot()?.() ?? []).map((row) => [row.id, row]));
  const tasks = scheduledTasks(work.tasks);
  function renderWorkHeader() {
    return (
      <header className="flex min-h-[60px] flex-wrap items-center gap-2.5 px-[18px] py-2">
        {onShowHistory && (
          <button className={icon} aria-label="Hiện lịch sử" onClick={onShowHistory}>
            <Icon name="panel" />
          </button>
        )}
        <h1 className="m-0 min-w-0 flex-1 truncate text-lg font-semibold">Công việc của AI</h1>
        {!!tasks.length && (
          <span className="text-xs text-(--muted)">
            {tasks.filter((task) => !task.done).length}/{tasks.length} đang bật
          </span>
        )}
      </header>
    );
  }

  return (
    <section className="flex min-w-0 flex-1 flex-col">
      {renderWorkHeader()}
      <div className="min-h-0 w-full flex-1 overflow-auto px-[18px] pb-6">
        {tasks.length ? (
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {tasks.map((task) => {
              const kind = info(task.ai);
              const problem = task.done ? null : blocked(task.ai, rows);
              const next = nextRunText(task.ai, task.done);
              function renderTaskControls() {
                return (
                  <div className="flex items-start gap-3">
                    <span className="grid size-9 flex-none place-items-center rounded-lg bg-(--blue-soft) text-(--blue)">
                      <Icon name={kind.icon} size={17} />
                    </span>
                    <div className={'min-w-0 flex-1 [overflow-wrap:anywhere]' + (task.done ? ' opacity-55' : '')}>
                      <strong className="block text-[15px] leading-snug">{task.title}</strong>
                      {task.ai.description && (
                        <p className="m-0 mt-1 text-[13px] text-(--muted)">{task.ai.description}</p>
                      )}
                      <div className="mt-2 flex flex-wrap gap-1.5 text-xs">
                        <span className={chip}>{kind.label}</span>
                        <span className={chip}>{kind.trigger}</span>
                        {task.project && <span className={chip}>{task.project}</span>}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      role="switch"
                      className={toggle + ' flex-none'}
                      aria-label={'Bật: ' + task.title}
                      title={task.done ? 'Đang tắt' : 'Đang bật'}
                      checked={!task.done}
                      onChange={() =>
                        save({
                          ...work,
                          tasks: work.tasks.map((item) => (item.id === task.id ? { ...item, done: !item.done } : item)),
                        })
                      }
                    />
                  </div>
                );
              }

              return (
                <li key={task.id} className="rounded-xl border border-(--line) bg-(--surface) p-4">
                  {renderTaskControls()}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-(--line) pt-3">
                    <span className="min-w-0 flex-1 text-xs text-(--muted)">{task.done ? 'Đang tắt' : next}</span>
                    <button
                      className={action}
                      type="button"
                      aria-label={'Sửa: ' + task.title}
                      aria-expanded={editing === task.id}
                      onClick={() => setEditing(editing === task.id ? '' : task.id)}
                    >
                      Sửa
                    </button>
                    <button
                      className={action + ' text-[#b42318]!'}
                      type="button"
                      aria-label={'Xóa: ' + task.title}
                      onClick={() => save({ ...work, tasks: work.tasks.filter((item) => item.id !== task.id) })}
                    >
                      <Icon name="trash" size={16} />
                      Xóa
                    </button>
                  </div>
                  {editing === task.id && (
                    <EditRules
                      task={task}
                      job={task.ai}
                      onCancel={() => setEditing('')}
                      onSave={(ai, title) => {
                        save({
                          ...work,
                          tasks: work.tasks.map((item) => (item.id === task.id ? { ...item, ai, title } : item)),
                        });
                        setEditing('');
                      }}
                    />
                  )}
                  {problem && (
                    <p className="m-0 mt-2 text-xs text-[#b42318]" role="alert">
                      {problem}
                    </p>
                  )}
                  {results[task.id] && (
                    <details className="mt-2 text-xs text-(--muted)">
                      <summary className="cursor-pointer">Kết quả gần nhất</summary>
                      <p className="m-0 mt-1 whitespace-pre-wrap">{results[task.id]}</p>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="pt-12 text-center text-sm text-(--muted)">Chưa có công việc nào.</p>
        )}
      </div>
    </section>
  );
}
