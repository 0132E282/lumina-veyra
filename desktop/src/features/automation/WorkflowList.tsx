import { useState } from 'react';
import { Icon } from '@/components/Icon';
import { ui } from '@/components/ui';
import { fold } from '@/features/inbox/search-text';
import { nodeMeta } from './meta';
import { btn, field } from './styles';
import type { Workflow } from './types';

type Props = {
  workflows: Workflow[];
  query: string;
  onQueryChange: (query: string) => void;
  onOpen: (workflow: Workflow) => void;
  onCreate: () => void;
  templates: Workflow[];
  onUseTemplate: (template: Workflow) => void;
  onDeleteTemplate: (templateId: string) => void;
  onRename: (workflowId: string, name: string, description: string) => void;
  onDelete: (workflowId: string) => void;
  onToggle: (workflowId: string, enabled: boolean) => void;
};

export function WorkflowList({
  workflows,
  query,
  onQueryChange,
  onOpen,
  onCreate,
  templates,
  onUseTemplate,
  onDeleteTemplate,
  onRename,
  onDelete,
  onToggle,
}: Props) {
  const [editingWorkflowId, setEditingWorkflowId] = useState<string | null>(null);
  const [editingDescription, setEditingDescription] = useState('');
  const [editingWorkflowName, setEditingWorkflowName] = useState('');
  const folded = fold(query);
  // Tìm theo tên workflow hoặc tên bước bên trong.
  const shown = folded
    ? workflows.filter((workflow) =>
        fold([workflow.name, ...workflow.nodes.map((node) => nodeMeta[node.kind].label)].join(' ')).includes(folded),
      )
    : workflows;

  function beginRenameWorkflow(workflow: Workflow) {
    setEditingWorkflowId(workflow.id);
    setEditingWorkflowName(workflow.name);
    setEditingDescription(workflow.description ?? '');
  }

  function finishRenameWorkflow(workflowId: string) {
    const name = editingWorkflowName.trim();
    if (name) onRename(workflowId, name, editingDescription.trim());
    setEditingWorkflowId(null);
  }

  return (
    <main className="min-h-screen bg-[#f7f6f3] p-6 text-(--ink) dark:bg-(--base)">
      <section className="mx-auto w-full max-w-[1600px]">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <div className="mr-auto">
            <h1 className="m-0 text-2xl font-bold">Workflows</h1>
            <p className="m-0 mt-1 text-sm text-(--muted)" aria-live="polite">
              {folded ? `${shown.length} / ${workflows.length}` : workflows.length} workflow
            </p>
          </div>
          <label className="flex h-10 w-full items-center gap-2 rounded-[10px] border border-(--line) bg-white px-3 text-(--muted) focus-within:border-(--blue) sm:w-80 dark:bg-(--surface)">
            <Icon name="search" size={16} />
            <input
              type="search"
              className="min-w-0 flex-1 border-0 bg-transparent text-sm text-(--ink) outline-none"
              placeholder="Tìm theo tên hoặc bước…"
              aria-label="Tìm workflow"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') onQueryChange('');
              }}
            />
          </label>
          <details className="relative">
            <summary className={btn + ' min-h-10 cursor-pointer list-none'}>
              <Icon name="jobs" size={15} /> Mẫu ({templates.length})
            </summary>
            <div className="absolute right-0 z-30 mt-2 w-72 rounded-xl border border-(--line) bg-white p-2 shadow-xl dark:bg-(--surface)">
              {templates.map((template) => (
                <div key={template.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    className="min-w-0 flex-1 cursor-pointer truncate rounded-lg border-0 bg-transparent px-2 py-2 text-left text-sm text-(--ink) hover:bg-(--line)"
                    title={`Tạo workflow từ mẫu ${template.name}`}
                    onClick={() => onUseTemplate(template)}
                  >
                    {template.name}
                  </button>
                  <button
                    className={btn + ' size-8 min-h-8 px-0'}
                    type="button"
                    aria-label={`Xóa mẫu ${template.name}`}
                    title="Xóa mẫu"
                    onClick={() => onDeleteTemplate(template.id)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
              ))}
            </div>
          </details>
          <button className={ui.btnPrimary + ' min-h-10 rounded-[10px]!'} type="button" onClick={onCreate}>
            <Icon name="plus" size={15} /> Workflow mới
          </button>
        </div>
        {!shown.length && (
          <div className="rounded-xl border border-dashed border-(--line) px-4 py-14 text-center text-(--muted)">
            {folded ? (
              <>
                <p className="m-0 mb-3">Không có workflow khớp “{query.trim()}”.</p>
                <button className={btn} type="button" onClick={() => onQueryChange('')}>
                  Xóa tìm kiếm
                </button>
              </>
            ) : (
              <p className="m-0">Chưa có workflow nào. Bấm “Workflow mới” để bắt đầu.</p>
            )}
          </div>
        )}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {shown.map((workflow) => (
            <div
              key={workflow.id}
              className="group relative flex min-h-24 cursor-pointer flex-col items-stretch justify-between gap-3 rounded-xl border border-(--line) bg-white p-4 text-(--ink) transition-[border-color,box-shadow] hover:border-(--blue) hover:shadow-md focus-visible:outline-2 focus-visible:outline-(--blue) dark:bg-(--surface)"
              role="button"
              tabIndex={0}
              aria-label={`Mở workflow ${workflow.name}`}
              onClick={() => onOpen(workflow)}
              onKeyDown={(event) => {
                if (event.target !== event.currentTarget) return;
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onOpen(workflow);
                }
              }}
            >
              <div className="flex items-start gap-2">
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer border-0 bg-transparent p-0 text-left text-(--ink)"
                  onClick={() => onOpen(workflow)}
                >
                  <span className="block truncate text-base font-semibold">{workflow.name}</span>
                  {workflow.description ? (
                    <span className="mt-1.5 line-clamp-2 text-sm font-normal text-(--muted)">
                      {workflow.description}
                    </span>
                  ) : null}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex gap-1" onClick={(event) => event.stopPropagation()}>
                  <button
                    className={btn + ' size-8 min-h-8 px-0'}
                    type="button"
                    aria-label={`Đổi tên ${workflow.name}`}
                    title="Sửa tên và mô tả"
                    onClick={() => beginRenameWorkflow(workflow)}
                  >
                    <span aria-hidden="true">✎</span>
                  </button>
                  <button
                    className={btn + ' size-8 min-h-8 px-0'}
                    type="button"
                    aria-label={`Xóa ${workflow.name}`}
                    title="Xóa workflow"
                    onClick={() => onDelete(workflow.id)}
                  >
                    <Icon name="trash" size={14} />
                  </button>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={workflow.enabled !== false}
                  aria-label={`Tự chạy ${workflow.name}`}
                  className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-xs text-(--muted)"
                  onClick={(event) => {
                    event.stopPropagation();
                    onToggle(workflow.id, workflow.enabled === false);
                  }}
                >
                  {workflow.enabled === false ? 'Đang tắt' : 'Đang bật'}
                  <span
                    aria-hidden="true"
                    className={
                      'flex h-5 w-9 items-center rounded-full p-0.5 transition-colors ' +
                      (workflow.enabled === false ? 'justify-start bg-(--line)' : 'justify-end bg-(--blue)')
                    }
                  >
                    <span className="size-4 rounded-full bg-white shadow" />
                  </span>
                </button>
              </div>
            </div>
          ))}
        </div>
        {editingWorkflowId ? (
          <div
            className="fixed inset-0 z-[100] grid place-items-center bg-black/50 p-4"
            onClick={() => setEditingWorkflowId(null)}
          >
            <section
              className="w-full max-w-md rounded-2xl border border-(--line) bg-white p-6 text-(--ink) shadow-2xl dark:bg-(--surface)"
              role="dialog"
              aria-modal="true"
              aria-labelledby="rename-workflow-title"
              onClick={(event) => event.stopPropagation()}
            >
              <h2 id="rename-workflow-title" className="m-0 mb-4 text-lg font-semibold">
                Sửa workflow
              </h2>
              <input
                autoFocus
                aria-label="Tên workflow"
                className={field + ' w-full'}
                value={editingWorkflowName}
                onChange={(event) => setEditingWorkflowName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') finishRenameWorkflow(editingWorkflowId);
                  if (event.key === 'Escape') setEditingWorkflowId(null);
                }}
              />
              <textarea
                aria-label="Mô tả workflow"
                className={field + ' mt-3 w-full resize-none'}
                rows={3}
                maxLength={200}
                placeholder="Mô tả ngắn (không bắt buộc)"
                value={editingDescription}
                onChange={(event) => setEditingDescription(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setEditingWorkflowId(null);
                }}
              />
              <div className="mt-5 flex justify-end gap-2">
                <button className={btn} type="button" onClick={() => setEditingWorkflowId(null)}>
                  Hủy
                </button>
                <button className={btn} type="button" onClick={() => finishRenameWorkflow(editingWorkflowId)}>
                  Lưu
                </button>
              </div>
            </section>
          </div>
        ) : null}
      </section>
    </main>
  );
}
