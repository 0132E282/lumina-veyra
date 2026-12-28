export const btn =
  'inline-flex min-h-9 cursor-pointer items-center justify-center gap-2 rounded-[8px] border border-(--line) bg-white px-3 text-sm font-medium text-(--ink) hover:bg-(--raised) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) disabled:cursor-not-allowed disabled:opacity-50 dark:bg-(--surface)';
export const field = `w-full rounded-[9px] border border-(--line) bg-white px-3 py-2.5 text-sm text-(--ink) outline-none focus-visible:border-(--blue) focus-visible:ring-2 focus-visible:ring-(--blue)/20 dark:bg-(--surface) [&:is(select)]:h-[42px] [&:is(select)]:appearance-none [&:is(select)]:bg-[url("data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='12'%20height='12'%20fill='none'%20stroke='%23888'%20stroke-width='1.6'%3E%3Cpath%20d='M3%204.5l3%203%203-3'/%3E%3C/svg%3E")] [&:is(select)]:bg-[position:right_12px_center] [&:is(select)]:bg-no-repeat [&:is(select)]:pr-9`;

const canvasControl =
  'cursor-pointer rounded-lg border border-[#414954] bg-[#292f38] text-[#eef1f4] hover:bg-[#343c47]';
export const canvasButton = `h-9 px-3 text-sm font-medium ${canvasControl}`;
export const canvasZoomButton = `size-9 ${canvasControl}`;
export const canvasSmallButton = `h-9 px-2.5 text-xs font-medium ${canvasControl}`;
export const port =
  'absolute top-1/2 grid size-[22px] -translate-y-1/2 cursor-crosshair place-items-center rounded-full border-2 border-[#171b21] bg-[#87a4f2] p-0 text-[14px] font-bold leading-none text-[#171b21] shadow-[0_0_0_1px_#7896e8] hover:scale-125 hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white motion-safe:transition-[scale,background-color]';
export const sectionHeading = 'm-0 text-xs font-semibold uppercase tracking-wide text-(--muted)';
// Ô nhập đã có viền focus riêng; tắt viền chung quanh cả nhãn.
export const fieldLabel = 'grid gap-1 text-[13px] font-medium focus-within:outline-none!';
