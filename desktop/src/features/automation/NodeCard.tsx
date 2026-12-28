import type { PointerEvent, Ref } from 'react';
import { Icon } from '@/components/Icon';
import { filledFields } from './fields';
import { isTriggerKind, nodeMeta } from './meta';
import { port } from './styles';
import type { FlowNode } from './types';

type Props = {
  node: FlowNode;
  selected: boolean;
  dragging: boolean;
  wireOver: boolean;
  dimmed: boolean;
  connectFrom: string | null;
  warnings: string[];
  cardRef: Ref<HTMLElement>;
  onOpen: () => void;
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onInputClick: () => void;
  onOutputPointerDown: (event: PointerEvent<HTMLButtonElement>) => void;
  onOutputPointerUp: () => void;
  onOutputClick: () => void;
};

export function NodeCard({
  node,
  selected,
  dragging,
  wireOver,
  dimmed,
  connectFrom,
  warnings,
  cardRef,
  onOpen,
  onPointerDown,
  onInputClick,
  onOutputPointerDown,
  onOutputPointerUp,
  onOutputClick,
}: Props) {
  const meta = nodeMeta[node.kind];
  const isTrigger = isTriggerKind(node.kind);
  const filled = filledFields(node);
  return (
    <article
      ref={cardRef}
      data-node={node.id}
      role="group"
      aria-label={`Node: ${node.title}. Nhấn Enter hoặc dấu cách để cấu hình.`}
      aria-keyshortcuts="Enter Space"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onOpen();
        }
      }}
      onPointerDown={onPointerDown}
      className={
        'absolute flex h-[136px] w-[300px] flex-col rounded-xl border bg-[#22272f] text-[#e6eaf0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8eaaff] motion-safe:transition-[scale,rotate,box-shadow] motion-safe:duration-150 ' +
        (dragging
          ? 'z-10 scale-[1.04] -rotate-1 cursor-grabbing shadow-[0_22px_48px_#000b] '
          : 'cursor-grab shadow-[0_8px_24px_#0007] active:cursor-grabbing ') +
        (wireOver
          ? 'scale-[1.03] border-[#c3d2ff] ring-4 ring-[#90aaff]/60'
          : selected
            ? 'border-[#90aaff] ring-1 ring-[#90aaff]'
            : 'border-[#414954]') +
        (dimmed ? ' opacity-25' : '')
      }
      style={{ left: node.x, top: node.y }}
    >
      <div className="flex min-h-[48px] items-center gap-2.5 border-b border-[#353c47] px-3">
        <span className={'grid size-8 flex-none place-items-center rounded-lg ' + meta.tint} aria-hidden="true">
          <Icon name={meta.icon} size={17} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[10px] font-semibold uppercase tracking-[.1em] text-[#9ca7b5]">
            {meta.category}
          </span>
          <span className="block truncate text-[13px] font-semibold">{node.title}</span>
        </span>
      </div>
      {filled.length ? (
        <ul className="m-0 grid list-none gap-1 px-3 py-2.5 text-[11.5px] leading-[1.45] text-[#abb4c1]">
          {filled.slice(0, 3).map((item) => (
            <li key={item.label} className="truncate">
              {item.label}: {item.value}
            </li>
          ))}
          {filled.length > 3 && <li>+{filled.length - 3} trường khác</li>}
        </ul>
      ) : (
        <p className="m-0 line-clamp-3 px-3 py-2.5 text-[11.5px] leading-[1.45] text-[#abb4c1]">{node.details}</p>
      )}
      {warnings.length > 0 && (
        <span
          className="absolute -top-2 -right-2 grid size-5 place-items-center rounded-full bg-[#f5cd78] text-[12px] font-bold text-[#3a2b06]"
          role="img"
          aria-label={`Cảnh báo: ${warnings.join(' ')}`}
          title={warnings.join('\n')}
        >
          !
        </span>
      )}
      {!isTrigger ? (
        <button
          className={`${port} -left-[11px]`}
          type="button"
          aria-label={connectFrom ? `Nối node vào ${node.title}` : `Cổng vào ${node.title}`}
          title={connectFrom ? 'Nối từ node đã chọn' : 'Cổng vào'}
          onKeyDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onInputClick();
          }}
        >
          <span aria-hidden="true">+</span>
        </button>
      ) : null}
      <button
        className={`${port} -right-[11px]`}
        type="button"
        aria-label={`Cổng ra ${node.title}`}
        title="Kéo sang node khác để nối, hoặc bấm rồi bấm cổng vào"
        onPointerDown={onOutputPointerDown}
        onPointerUp={(event) => {
          event.stopPropagation();
          onOutputPointerUp();
        }}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onOutputClick();
        }}
      >
        <span aria-hidden="true">+</span>
      </button>
    </article>
  );
}
