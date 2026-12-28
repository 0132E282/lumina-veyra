export function ReplyComposerPreview({
  sender,
  text,
  onCancel,
}: {
  sender: string;
  text: string;
  onCancel: () => void;
}) {
  return (
    <div className="mx-3 mt-2 flex items-center justify-between gap-2 rounded border-l-2 border-[#0068ff] bg-[#eceff3] px-3 py-2 text-xs">
      <div className="grid min-w-0 flex-1">
        <strong className="text-[13px] text-[#101828]">
          <span className="text-[#344054]" aria-hidden="true">
            ❞
          </span>{' '}
          Trả lời {sender}
        </strong>
        <span className="overflow-hidden text-[13px] text-ellipsis whitespace-nowrap text-[#475467]">
          {text.slice(0, 120)}
        </span>
      </div>
      <button
        type="button"
        className="grid size-7 min-h-0 min-w-0 flex-none cursor-pointer place-items-center rounded-full border-0 bg-transparent p-0 text-sm leading-none text-[#667085] transition-colors duration-150 hover:bg-[#d0d5dd] hover:text-[#101828] focus-visible:bg-[#d0d5dd] focus-visible:text-[#101828]"
        aria-label="Hủy trả lời"
        onClick={onCancel}
      >
        ✕
      </button>
    </div>
  );
}
