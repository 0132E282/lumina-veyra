import { canvasButton, canvasSmallButton, canvasZoomButton } from './styles';
import type { NodeFilter } from './types';

type Props = {
  paletteOpen: boolean;
  canArrange: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canConfigure: boolean;
  zoom: number;
  filter: NodeFilter;
  onShowList: () => void;
  onOpenPalette: () => void;
  onArrange: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onConfigure: () => void;
  onZoom: (factor: number) => void;
  onFit: () => void;
  onFilterChange: (filter: NodeFilter) => void;
};

export function CanvasToolbar({
  paletteOpen,
  canArrange,
  canUndo,
  canRedo,
  canConfigure,
  zoom,
  filter,
  onShowList,
  onOpenPalette,
  onArrange,
  onUndo,
  onRedo,
  onConfigure,
  onZoom,
  onFit,
  onFilterChange,
}: Props) {
  return (
    <div className="absolute top-3 left-3 right-3 z-30 flex max-w-[calc(100%-24px)] flex-wrap items-center gap-2 rounded-xl border border-[#343b46] bg-[#20252d]/95 p-2 shadow-lg">
      <button className={canvasButton} type="button" onClick={onShowList}>
        Workflows
      </button>
      {!paletteOpen && (
        <button className={canvasButton} type="button" onClick={onOpenPalette}>
          » Thêm node
        </button>
      )}
      <button
        className={`${canvasButton} disabled:cursor-not-allowed disabled:opacity-50`}
        type="button"
        onClick={onArrange}
        disabled={!canArrange}
        title="Sắp xếp node theo độ sâu kết nối"
      >
        Sắp xếp
      </button>
      <button
        className={`${canvasZoomButton} disabled:cursor-not-allowed disabled:opacity-50`}
        type="button"
        onClick={onUndo}
        disabled={!canUndo}
        aria-label="Hoàn tác"
        title="Hoàn tác (⌘Z)"
      >
        ↶
      </button>
      <button
        className={`${canvasZoomButton} disabled:cursor-not-allowed disabled:opacity-50`}
        type="button"
        onClick={onRedo}
        disabled={!canRedo}
        aria-label="Làm lại"
        title="Làm lại (⇧⌘Z)"
      >
        ↷
      </button>
      <button
        className="h-9 cursor-pointer rounded-lg border border-[#8eaaff] bg-[#30436b] px-3 text-sm font-semibold text-white hover:bg-[#3a5180] disabled:cursor-not-allowed disabled:opacity-50"
        type="button"
        onClick={onConfigure}
        disabled={!canConfigure}
      >
        Cấu hình node
      </button>
      <span className="mx-1 h-6 w-px bg-[#414954]" aria-hidden="true" />
      <button
        className={canvasZoomButton}
        type="button"
        onClick={() => onZoom(0.85)}
        aria-label="Thu nhỏ canvas"
        title="Thu nhỏ"
      >
        −
      </button>
      <span className="min-w-10 text-center text-xs tabular-nums text-[#c3cbd5]">{Math.round(zoom * 100)}%</span>
      <button
        className={canvasZoomButton}
        type="button"
        onClick={() => onZoom(1.18)}
        aria-label="Phóng to canvas"
        title="Phóng to"
      >
        +
      </button>
      <button className={canvasSmallButton} type="button" onClick={onFit}>
        Fit view
      </button>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <select
          className="h-9 cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] px-2 text-sm text-[#eef1f4]"
          aria-label="Lọc theo loại node"
          value={filter.type}
          onChange={(event) => onFilterChange({ ...filter, type: event.target.value as NodeFilter['type'] })}
        >
          <option value="all">Tất cả node</option>
          <option value="trigger">Kích hoạt</option>
          <option value="action">Thao tác</option>
          <option value="unlinked">Chưa nối</option>
        </select>
        <input
          className="h-9 w-44 rounded-lg border border-[#414954] bg-[#292f38] px-3 text-sm text-[#eef1f4] placeholder:text-[#8b95a3]"
          type="search"
          aria-label="Lọc node trên canvas"
          placeholder="Lọc node…"
          value={filter.text}
          onChange={(event) => onFilterChange({ ...filter, text: event.target.value })}
          onKeyDown={(event) => {
            if (event.key === 'Escape') onFilterChange({ ...filter, text: '' });
          }}
        />
      </div>
    </div>
  );
}
