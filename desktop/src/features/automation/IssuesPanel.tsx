import { useState } from 'react';
import type { Issue } from './validate';
import type { FlowNode } from './types';

type Props = { issues: Issue[]; nodesById: Map<string, FlowNode>; onSelect: (nodeId: string) => void };

/** Cảnh báo lặp ở nhiều node được gom thành một nhóm; còn lại liệt kê theo từng node. */
const groups: { title: string; match: string }[] = [
  { title: 'Chưa nối với kích hoạt', match: 'Không đi tới được từ kích hoạt.' },
  { title: 'Nằm trong vòng lặp', match: 'Nằm trong một vòng lặp.' },
];
const heading = 'm-0 px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-[#8b95a3] uppercase';

export function IssuesPanel({ issues, nodesById, onSelect }: Props) {
  const [open, setOpen] = useState(false);
  const select = (nodeId: string) => {
    setOpen(false);
    onSelect(nodeId);
  };
  const details = issues.filter((issue) => !groups.some((group) => group.match === issue.message));

  return (
    <div
      data-overlay
      className="absolute bottom-3 left-3 z-20 flex max-h-[60%] w-80 max-w-[calc(100%-24px)] flex-col-reverse items-start gap-2 text-xs text-[#e5eaf2]"
    >
      <button
        type="button"
        className={
          'cursor-pointer rounded-full border bg-[#20252d] px-3 py-1.5 font-semibold hover:bg-[#2b313a] disabled:cursor-default ' +
          (issues.length ? 'border-[#8a6d2f] text-[#f5cd78]' : 'border-[#414954] text-[#90dfc5]')
        }
        aria-expanded={open && issues.length > 0}
        disabled={!issues.length}
        onClick={() => setOpen((current) => !current)}
      >
        {issues.length ? `⚠ ${issues.length} cảnh báo` : '✓ Không có cảnh báo'}
      </button>
      {open && issues.length > 0 && (
        <div
          className="min-h-0 w-full overflow-y-auto rounded-xl border border-[#414954] bg-[#20252d] p-1.5 shadow-lg [scrollbar-color:#414954_transparent] [scrollbar-width:thin]"
          role="group"
          aria-label="Danh sách cảnh báo"
        >
          {groups.map((group) => {
            const found = issues.flatMap((issue) => {
              const node = issue.message === group.match ? nodesById.get(issue.nodeId ?? '') : undefined;
              return node ? [node] : [];
            });
            if (!found.length) return null;
            return (
              <section key={group.title}>
                <h3 className={heading}>
                  {group.title} · {found.length}
                </h3>
                <div className="flex flex-wrap gap-1.5 px-2 pb-1">
                  {found.map((node) => (
                    <button
                      key={node.id}
                      type="button"
                      className="max-w-full cursor-pointer truncate rounded-full border border-[#414954] bg-[#292f38] px-2.5 py-1 text-[#e5eaf2] hover:border-[#90aaff]"
                      onClick={() => select(node.id)}
                    >
                      {node.title}
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
          {details.length > 0 && (
            <section>
              <h3 className={heading}>Cần bổ sung · {details.length}</h3>
              {details.map((issue) => {
                const node = nodesById.get(issue.nodeId ?? '');
                return (
                  <button
                    key={`${issue.nodeId}:${issue.message}`}
                    type="button"
                    className="block w-full cursor-pointer rounded-md border-0 bg-transparent px-2 py-1.5 text-left text-[#e5eaf2] hover:bg-[#343c47] disabled:cursor-default disabled:hover:bg-transparent"
                    disabled={!node}
                    onClick={() => node && select(node.id)}
                  >
                    {node && <span className="block truncate font-semibold">{node.title}</span>}
                    <span className="block text-[#aab3c0]">{issue.message}</span>
                  </button>
                );
              })}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
