// Lớp Tailwind dùng chung cho cửa sổ chat nhỏ (Zalo trong ChatDock và các kênh khác trong ChannelPopups).
export const dock = {
  root: 'pointer-events-none fixed right-4 bottom-3 z-[60] flex items-end gap-3 [&>*]:pointer-events-auto',
  windows: 'flex items-end gap-3',
  bubbles: 'flex flex-col-reverse gap-3 pb-32',
  bubble:
    'group/bubble relative animate-[bubble-pop_420ms_cubic-bezier(.34,1.4,.64,1)_both] motion-reduce:animate-none',
  bubbleOpen:
    'grid size-12 cursor-pointer place-items-center rounded-full border-2 border-white bg-white p-0 shadow-[0_2px_8px_rgb(16_24_40/28%)] [&_[data-avatar]]:size-12 [&_[data-avatar]]:border-2 [&_[data-avatar]]:border-white [&_[data-avatar]]:shadow-[0_6px_18px_rgb(16_24_40/28%)] [&_[data-avatar]]:transition-[transform,box-shadow] [&_[data-avatar]]:duration-[120ms] motion-reduce:[&_[data-avatar]]:transition-none [&:hover_[data-avatar]]:-translate-y-0.5 [&:hover_[data-avatar]]:shadow-[0_8px_22px_rgb(16_24_40/34%)]',
  bubbleRing:
    '[&_[data-avatar]]:animate-[bubble-ring_1.8s_ease-out_infinite] motion-reduce:[&_[data-avatar]]:animate-none',
  badge:
    'absolute -top-1 -right-1 min-w-[18px] animate-[bubble-badge_1.6s_ease-in-out_infinite] rounded-full bg-[#f04438] px-[5px] text-center text-[11px] leading-[18px] text-white motion-reduce:animate-none',
  bubbleClose:
    'absolute -top-[5px] -left-[5px] hidden size-[18px] cursor-pointer place-items-center rounded-full border border-[#e4e7ec] bg-white p-0 text-[#475467] shadow-[0_1px_4px_rgb(16_24_40/22%)] group-hover/bubble:grid hover:bg-[#f2f4f7] hover:text-[#101828]',
  window:
    'chat-dock-window relative flex h-[min(620px,calc(100vh-84px))] w-[min(400px,calc(100vw-32px))] animate-[dock-window-in_220ms_ease-out_both] flex-col overflow-hidden rounded-t-[14px] border border-b-0 border-[#e4e7ec] bg-white shadow-[0_2px_4px_rgb(16_24_40/4%),0_12px_32px_rgb(16_24_40/18%)] transition-[border-radius] duration-[120ms] motion-reduce:transition-none motion-reduce:animate-none data-[floating]:rounded-[14px] data-[floating]:border-b data-[floating]:shadow-[0_12px_32px_rgb(16_24_40/22%)] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink)',
  header:
    'cursor-grab touch-none select-none data-[dragging]:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#0068ff] flex items-center gap-1 border-b border-[#e4e7ec] bg-white py-2.5 pr-2.5 pl-3 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) [&_[data-avatar]]:mr-1.5 [&_[data-avatar]]:size-[30px] [&_[data-avatar]]:text-[13px] [&_button]:grid [&_button]:size-[30px] [&_button]:cursor-pointer [&_button]:place-items-center [&_button]:rounded-lg [&_button]:border-0 [&_button]:bg-transparent [&_button]:p-0 [&_button]:text-[#667085] [&_button:hover]:bg-[#f2f4f7] [&_button:hover]:text-[#101828]',
  title:
    'min-w-0 flex-1 overflow-hidden text-[15px] font-semibold text-ellipsis whitespace-nowrap text-[#101828] dark:text-(--ink)',
  call: 'text-[#175cd3]! hover:bg-[#eff6ff]! hover:text-[#175cd3]!',
  note: 'bg-[#eff6ff] px-3 py-1.5 text-xs leading-[1.4] text-[#175cd3]',
  noteButton:
    'cursor-pointer border-0 bg-transparent p-0 text-[length:inherit] leading-[inherit] font-semibold text-inherit underline',
  error: 'bg-[#fef3f2] px-3 py-1.5 text-xs text-[#b42318]',
  dropOverlay:
    'pointer-events-none absolute inset-0 z-40 grid content-center justify-items-center gap-1 rounded-[inherit] border-2 border-dashed border-[#0068ff] bg-[rgb(234_242_255/92%)] text-[#175cd3]',
  dropTitle: 'text-base font-bold',
  dropHint: 'text-xs text-[#475467]',
};
