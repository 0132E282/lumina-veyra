import { Icon } from '@/components/Icon';
import { nodeGroups, nodeMeta } from './meta';
import { btn, field } from './styles';
import type { NodeKind } from './types';

type Props = {
  hidden: boolean;
  disabled: boolean;
  search: string;
  onSearchChange: (search: string) => void;
  onAdd: (kind: NodeKind) => void;
  onCollapse: () => void;
};

export function NodePalette({ hidden, disabled, search, onSearchChange, onAdd, onCollapse }: Props) {
  return (
    <aside
      hidden={hidden}
      className="min-h-0 min-w-0 overflow-y-auto [scrollbar-color:var(--line)_transparent] [scrollbar-width:thin] border-b border-(--line) bg-white p-3 dark:bg-(--surface) lg:border-b-0 lg:border-r"
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="m-0 px-1 text-sm font-semibold">Thêm node</h2>
        <button
          className={btn + ' size-8 min-h-8 px-0'}
          type="button"
          aria-label="Thu gọn danh sách node"
          title="Thu gọn"
          onClick={onCollapse}
        >
          <span aria-hidden="true">«</span>
        </button>
      </div>
      <input
        className={field + ' mb-3 w-full'}
        type="search"
        aria-label="Tìm node"
        placeholder="Tìm node..."
        value={search}
        onChange={(event) => onSearchChange(event.target.value)}
      />
      <div className="grid gap-4">
        {nodeGroups.map((group) => {
          const matchingKinds = group.kinds.filter((kind) =>
            nodeMeta[kind].label.toLowerCase().includes(search.trim().toLowerCase()),
          );
          if (matchingKinds.length === 0) return null;
          return (
            <section key={group.label} className="grid gap-1" aria-label={group.label}>
              <h3 className="m-0 px-1 text-[11px] font-semibold uppercase tracking-wide text-(--muted)">
                {group.label}
              </h3>
              {matchingKinds.map((kind) => (
                <button
                  key={kind}
                  className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 rounded-lg border-0 bg-transparent px-2.5 py-1.5 text-left text-sm text-(--ink) hover:bg-(--raised)"
                  type="button"
                  title={nodeMeta[kind].label}
                  onClick={() => onAdd(kind)}
                  disabled={disabled}
                >
                  <Icon name={nodeMeta[kind].icon} size={16} />
                  <span className="min-w-0 whitespace-normal">{nodeMeta[kind].label}</span>
                </button>
              ))}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
