import { ReportSend } from './ReportSend';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/Icon';
import { nodeFields } from './fields';
import { ancestorsOf } from './graph';
import { isTriggerKind, nodeDefaults, nodeGroups, nodeMeta } from './meta';
import { NodeFields } from './NodeFields';
import { btn, field, fieldLabel, sectionHeading } from './styles';
import type { FlowEdge, FlowNode, NodeDraft, NodeKind } from './types';

type Props = {
  node: FlowNode;
  edges: FlowEdge[];
  nodesById: Map<string, FlowNode>;
  saveError: string;
  /** Workflow đã có node kích hoạt khác nên node này không đổi sang kích hoạt được. */
  onDuplicate: (draft: NodeDraft) => void;
  onSave: (draft: NodeDraft) => void;
  onDelete: () => void;
  onRemoveEdge: (edgeId: string) => void;
  onClose: () => void;
};

const draftOf = (node: FlowNode): NodeDraft => ({
  kind: node.kind,
  title: node.title,
  details: node.details,
  sourceUrl: node.sourceUrl,
  referenceFile: node.referenceFile,
  config: node.config,
  refs: node.refs,
});

export function NodeConfigDialog({
  node,
  edges,
  nodesById,
  saveError,
  onDuplicate,
  onSave,
  onDelete,
  onRemoveEdge,
  onClose,
}: Props) {
  const [draft, setDraft] = useState(() => draftOf(node));
  const dialogRef = useRef<HTMLElement>(null);
  const incoming = edges.filter((edge) => edge.to === node.id);
  const outgoing = edges.filter((edge) => edge.from === node.id);

  useEffect(() => dialogRef.current?.focus(), []);

  const fields = nodeFields[draft.kind];
  const saved = (): NodeDraft => ({
    ...draft,
  });

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/60 p-4" onClick={() => onClose()}>
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="node-config-title"
        tabIndex={-1}
        className="max-h-[min(92vh,900px)] w-full max-w-4xl overflow-y-auto rounded-2xl border border-(--line) bg-white p-5 text-(--ink) shadow-2xl outline-none dark:bg-(--surface) sm:p-7"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <header className="mb-3 flex items-center justify-between gap-3">
          <div>
            <h2 id="node-config-title" className="m-0 text-lg font-semibold">
              Cấu hình node
            </h2>
            <p className="m-0 mt-1 text-xs text-(--muted)">{nodeMeta[draft.kind].category}</p>
          </div>
          <div className="flex items-center gap-2">
            <button
              className={btn + ' min-h-11 px-4'}
              type="button"
              disabled={isTriggerKind(node.kind)}
              title={isTriggerKind(node.kind) ? 'Mỗi workflow chỉ có một node kích hoạt' : 'Lưu rồi tạo bản sao'}
              onClick={() => onDuplicate(saved())}
            >
              Nhân bản node
            </button>
            <button
              className={btn + ' min-h-11 border-[#f1b4b0] bg-[#fff4f2] px-4 text-[#b42318] hover:bg-[#fee4e2]'}
              type="button"
              onClick={onDelete}
            >
              <Icon name="trash" size={15} />
              Xóa node
            </button>
            <button className={btn} type="button" aria-label="Đóng cấu hình node" onClick={() => onClose()}>
              <Icon name="close" size={16} />
            </button>
          </div>
        </header>
        <div className="grid gap-4">
          <section
            className="grid gap-3 rounded-xl border border-(--line) bg-(--raised)/50 p-4"
            aria-labelledby="node-info-heading"
          >
            <h3 id="node-info-heading" className={sectionHeading}>
              Thông tin node
            </h3>
            <div className="grid gap-3 md:grid-cols-2">
              <label className={fieldLabel}>
                Loại node
                <select
                  className={field}
                  aria-label="Loại node"
                  value={draft.kind}
                  onChange={(event) => {
                    const kind = event.target.value as NodeKind;
                    setDraft({
                      kind,
                      title: nodeMeta[kind].label,
                      details: nodeDefaults[kind],
                      config: undefined,
                      refs: undefined,
                      sourceUrl: undefined,
                      referenceFile: undefined,
                    });
                  }}
                >
                  {!nodeGroups.some((group) => group.kinds.includes(draft.kind)) && (
                    <option value={draft.kind}>{nodeMeta[draft.kind].label}</option>
                  )}
                  {nodeGroups.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.kinds.map((kind) => (
                        <option key={kind} value={kind}>
                          {nodeMeta[kind].label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
              <label className={fieldLabel}>
                Tên node
                <input
                  className={field}
                  value={draft.title}
                  onChange={(event) => setDraft((draft) => ({ ...draft, title: event.target.value }))}
                />
              </label>
              <label className={`${fieldLabel} md:col-span-2`}>
                Mô tả / cấu hình
                <textarea
                  className={field + ' min-h-24 resize-y'}
                  value={draft.details}
                  onChange={(event) => setDraft((draft) => ({ ...draft, details: event.target.value }))}
                />
              </label>
            </div>
            {isTriggerKind(draft.kind) && (
              <p className="m-0 text-xs text-(--muted)">
                Mỗi điều kiện kích hoạt là một node. Thêm node kích hoạt khác trên sơ đồ; khớp một node là workflow
                chạy.
              </p>
            )}
            {fields && (
              <NodeFields
                fields={fields}
                config={draft.config}
                refs={draft.refs}
                sources={ancestorsOf(node.id, [...nodesById.values()], edges)}
                onRefChange={(key, ref) =>
                  setDraft((current) => {
                    const refs = { ...current.refs };
                    if (ref) refs[key] = ref;
                    else delete refs[key];
                    return { ...current, refs: Object.keys(refs).length ? refs : undefined };
                  })
                }
                onChange={(key, value) =>
                  setDraft((current) => ({ ...current, config: { ...current.config, [key]: value } }))
                }
              />
            )}
          </section>
          {draft.kind === 'report' && (
            <ReportSend
              workflow={{
                id: '',
                name: '',
                edges,
                // Dùng cấu hình đang sửa của node này, kể cả khi chưa bấm lưu.
                nodes: [...nodesById.values()].map((item) => (item.id === node.id ? { ...item, ...draft } : item)),
              }}
            />
          )}
          <section className="grid gap-1.5 border-t border-(--line) pt-3" aria-labelledby="node-connections-heading">
            <h3 id="node-connections-heading" className={sectionHeading}>
              Kết nối
            </h3>
            {[...incoming, ...outgoing].map((edge) => {
              const isIncoming = edge.to === node.id;
              const other = nodesById.get(isIncoming ? edge.from : edge.to);
              return other ? (
                <EdgeRow
                  key={edge.id}
                  label={`${isIncoming ? 'Từ' : 'Đến'}: ${other.title}`}
                  onRemove={() => onRemoveEdge(edge.id)}
                />
              ) : null;
            })}
            {!incoming.length && !outgoing.length ? (
              <p className="m-0 text-xs text-(--muted)">Chưa có kết nối. Dùng cổng tròn trên canvas để nối node.</p>
            ) : null}
          </section>
          <section className="grid gap-2 border-t border-(--line) pt-3" aria-labelledby="runner-status-heading">
            <h3 id="runner-status-heading" className={sectionHeading}>
              Trạng thái runner
            </h3>
            <div className="rounded-lg border border-[#e8d4a5] bg-[#fff8e7] p-3 text-xs leading-5 text-[#604a1d]">
              {draft.kind === 'report' ? 'Node Báo cáo gửi email theo lịch khi app đang mở. ' : ''}Workflow chưa tự chạy
              hết các bước; ngoài phần đó, node không chạy hành động, đọc dữ liệu, gửi tin hoặc thư, sửa danh bạ, gọi
              AI, đăng nội dung hay tạo sự kiện/báo cáo.
            </div>
            {saveError ? (
              <p className="m-0 text-sm text-[#b42318]" role="alert">
                {saveError}
              </p>
            ) : null}
          </section>
        </div>
        <footer className="sticky bottom-[-28px] -mx-5 -mb-7 mt-4 flex justify-between gap-3 border-t border-(--line) bg-white/95 px-5 py-3 backdrop-blur dark:bg-(--surface)/95 sm:-mx-7 sm:px-7">
          <button
            className={btn + ' min-h-11 border-(--blue)! bg-(--blue)! px-5 text-white! hover:opacity-90'}
            type="button"
            onClick={() => {
              onSave(saved());
              onClose();
            }}
          >
            Cập nhật node
          </button>
        </footer>
      </section>
    </div>
  );
}

function EdgeRow({ label, onRemove }: { label: string; onRemove: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-(--line) px-2.5 py-2 text-xs">
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <button
        className="cursor-pointer border-0 bg-transparent px-1 text-(--muted) hover:text-(--danger)"
        type="button"
        onClick={onRemove}
        aria-label={`Ngắt ${label}`}
      >
        Ngắt
      </button>
    </div>
  );
}
