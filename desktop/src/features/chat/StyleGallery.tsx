import { STYLE_LOOK, VIDEO_STYLES } from '@/features/chat/video-styles';

/** Chọn phong cách video bằng thẻ có hình xem trước. Hiện ở khung chat Agent khi quy trình tới bước viết kịch bản. */
export function StyleGallery({ value, onChange }: { value: string; onChange: (label: string) => void }) {
  const cards = [{ id: 'auto', label: 'AI tự chọn', direction: '' }, ...VIDEO_STYLES];
  return (
    <section
      className="mx-3.5 mb-3 rounded-lg border border-(--line) bg-(--surface) p-2.5"
      aria-label="Chọn phong cách video"
    >
      <strong className="mb-2 block text-[13px] text-(--ink)">Phong cách video</strong>
      <div className="grid max-h-[38vh] grid-cols-2 gap-2 overflow-y-auto pr-0.5">
        {cards.map((card) => {
          const look = STYLE_LOOK[card.id];
          const selected = card.id === 'auto' ? !value : value === card.label;
          return (
            <button
              key={card.id}
              type="button"
              aria-pressed={selected}
              title={card.direction || 'Để AI chọn phong cách hợp với ý tưởng'}
              onClick={() => onChange(card.id === 'auto' ? '' : card.label)}
              className={
                'relative flex aspect-[16/10] cursor-pointer flex-col justify-end overflow-hidden rounded-xl border-2 p-2 text-left text-[12px] font-semibold text-white shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) ' +
                (selected
                  ? 'border-(--blue) ring-2 ring-(--blue) ring-offset-2 ring-offset-(--surface)'
                  : 'border-transparent')
              }
              style={{
                background: look
                  ? `linear-gradient(135deg, ${look.from}, ${look.to})`
                  : 'linear-gradient(135deg, #5a6b8c, #2a3350)',
              }}
            >
              <span className="absolute top-1.5 right-2 text-[26px] drop-shadow" aria-hidden="true">
                {look?.emoji ?? '✨'}
              </span>
              <span className="rounded-md bg-black/45 px-1.5 py-0.5 leading-tight">
                {card.label}
                {selected ? ' ✓' : ''}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
