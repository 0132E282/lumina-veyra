import { useState } from 'react';
import { loadWorkflows } from './storage';
import type { Workflow } from './types';

type State = { workflows: Workflow[]; past: Workflow[]; future: Workflow[]; tag: string };

const clean = (workflows: Workflow[]): State => ({ workflows, past: [], future: [], tag: '' });
const put = (workflows: Workflow[], next: Workflow) =>
  workflows.map((workflow) => (workflow.id === next.id ? next : workflow));

/** Chuyển một bước giữa hai ngăn xếp hoàn tác và làm lại. */
function step(state: State, id: string, from: 'past' | 'future'): State {
  const current = state.workflows.find((workflow) => workflow.id === id);
  const next = state[from].at(-1);
  if (!current || !next) return state;
  const to = from === 'past' ? 'future' : 'past';
  return {
    ...state,
    workflows: put(state.workflows, next),
    [from]: state[from].slice(0, -1),
    [to]: [...state[to], current],
    tag: '',
  };
}

/** Danh sách workflow kèm lịch sử hoàn tác của workflow đang sửa. */
export function useWorkflowStore() {
  const [state, setState] = useState(() => clean(loadWorkflows()));

  return {
    workflows: state.workflows,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    /** Sửa một workflow. Các lần sửa liên tiếp cùng `tag` (một lượt kéo) gộp thành một bước hoàn tác. */
    edit(id: string, update: (workflow: Workflow) => Workflow, tag = '') {
      setState((current) => {
        const workflow = current.workflows.find((item) => item.id === id);
        const next = workflow && update(workflow);
        // Lưu mà không đổi gì thì không tạo bước hoàn tác.
        if (!workflow || !next || JSON.stringify(next) === JSON.stringify(workflow)) return current;
        const merged = tag !== '' && tag === current.tag;
        return {
          workflows: put(current.workflows, next),
          past: merged ? current.past : [...current.past, workflow].slice(-100),
          future: [],
          tag,
        };
      });
    },
    /** Thay đổi danh sách (tạo, đổi tên, nhân bản, xóa workflow) và bắt đầu lịch sử mới. */
    updateList(update: (workflows: Workflow[]) => Workflow[]) {
      setState((current) => clean(update(current.workflows)));
    },
    resetHistory: () => setState((current) => clean(current.workflows)),
    undo: (id: string) => setState((current) => step(current, id, 'past')),
    redo: (id: string) => setState((current) => step(current, id, 'future')),
  };
}
