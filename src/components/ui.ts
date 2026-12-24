// Lớp Tailwind dùng chung. Màu lấy từ biến của app nên tự đổi theo giao diện tối.
export const ui = {
  // Nút chính/phụ của app (thay cho .button.button-primary và .chat-secondary-button). Tone = chỉ màu, dùng khi tự đặt kích thước.
  btnPrimaryTone:
    'border border-(--blue) bg-(--blue) text-white hover:bg-(--blue-dark) dark:bg-(--blue-dark) dark:hover:bg-(--blue-dark)',
  btnPrimary:
    'inline-flex min-h-10 cursor-pointer items-center justify-center gap-[7px] rounded-[7px] border border-(--blue) bg-(--blue) px-4.5 text-base leading-tight font-[650] text-white hover:bg-(--blue-dark) dark:bg-(--blue-dark) dark:hover:bg-(--blue-dark)',
  btnSecondaryTone:
    'border border-[#dfe3dc] bg-white text-[#556057] disabled:border-[#e2e5e0] disabled:bg-[#f0f1ee] disabled:text-[#9da49b] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)',
  btnSecondary:
    'min-h-10 cursor-pointer rounded-[5px] border border-[#dfe3dc] bg-white px-4.5 text-base leading-tight font-[650] text-[#556057] disabled:cursor-not-allowed disabled:border-[#e2e5e0] disabled:bg-[#f0f1ee] disabled:text-[#9da49b] dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) dark:hover:bg-(--raised) dark:hover:text-(--blue)',
  // Nút: ghép với "button-primary" hoặc "chat-secondary-button" của app; "!" để thắng CSS cũ không nằm trong layer.
  button:
    'inline-flex min-h-10 items-center justify-center gap-2 rounded-lg px-4.5 text-sm font-semibold no-underline disabled:cursor-not-allowed disabled:opacity-50',
  buttonBlock: 'w-full sm:w-auto',
  buttonSecondary: 'border! border-(--line)! bg-(--surface)! text-(--ink)! hover:bg-(--raised)!',
  hint: 'm-0 text-[13px] leading-normal text-(--muted)',
  label: 'mb-2 p-0 text-[13px] font-semibold text-(--muted)',
  badge:
    'inline-grid h-5.5 min-w-5.5 flex-none place-items-center rounded-md bg-(--blue-soft) px-1 text-xs leading-none font-bold text-(--blue)',
  input:
    'box-border rounded-lg border border-(--line) bg-(--surface) px-3 text-sm text-(--ink) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--blue) dark:bg-(--raised)',
  // Khung hộp thoại (<dialog>): m-auto để vẫn ở giữa khi preflight xóa margin mặc định của trình duyệt.
  dialog:
    'm-auto w-[min(420px,calc(100%-32px))] rounded-[14px] border border-(--line) bg-white p-6 shadow-[0_18px_54px_rgba(20,30,60,.24)] backdrop:bg-[rgba(17,22,18,.42)] dark:bg-(--surface) dark:text-(--ink) [&_h2]:m-0 [&_h2]:mb-4.5 [&_h2]:text-lg [&_h2]:text-(--ink)',
  dialogForm:
    'flex flex-col items-stretch gap-3 [&_input:not([type=checkbox])]:box-border [&_input:not([type=checkbox])]:h-[34px] [&_input:not([type=checkbox])]:min-w-0 [&_input:not([type=checkbox])]:flex-1 [&_input:not([type=checkbox])]:rounded-lg [&_input:not([type=checkbox])]:border [&_input:not([type=checkbox])]:border-(--blue-line) [&_input:not([type=checkbox])]:bg-white [&_input:not([type=checkbox])]:px-2.5 [&_input:not([type=checkbox])]:text-[13px] dark:[&_input:not([type=checkbox])]:border-(--line) dark:[&_input:not([type=checkbox])]:bg-(--raised) dark:[&_input:not([type=checkbox])]:text-(--ink)',
  // Hàng nút; trong dialog có data-channel-connect (kết nối kênh) nút nhỏ gọn hơn.
  dialogActions:
    'flex justify-end gap-2 [[data-channel-connect]_&_button]:min-h-10 [[data-channel-connect]_&_button]:px-4.5 [[data-channel-connect]_&_button]:py-0 [[data-channel-connect]_&_button]:text-sm [[data-channel-connect]_&_button]:leading-[1.2] [[data-channel-connect]_&_button]:whitespace-nowrap',
  // Trang kết nối kênh trong Cài đặt (Zalo, Messenger, Mail, Discord): thanh tiêu đề, khung trống, thẻ tài khoản.
  connectToolbar:
    'mb-3.5 flex flex-wrap items-center justify-between gap-3 [&_strong]:text-lg [&_strong]:leading-[1.4] [&_button]:min-h-11 [&_button]:rounded-lg [&_button]:border-0 [&_button]:px-3.5 [&_button]:py-[9px] [&_button]:text-base',
  connectEmpty:
    'rounded-xl border border-dashed border-[#d0d5dd] px-5 py-12 text-center text-[#667085] min-[601px]:px-6 min-[601px]:py-20 dark:border-(--line) dark:bg-(--raised) dark:text-(--ink) [&_h2]:my-[.83em] [&_h2]:text-[23px] [&_h2]:leading-[1.35] [&_h2]:font-bold [&_h2]:text-[#101828] dark:[&_h2]:text-(--ink) [&_p]:mx-auto [&_p]:my-3 [&_p]:max-w-[62ch] [&_p]:text-[17px] [&_p]:leading-[1.6] [&_p]:text-[#475467] dark:[&_p]:text-(--muted) [&_button]:mt-3 [&_button]:min-h-11 [&_button]:text-base [&_a]:text-[#155eef]',
  accountCard:
    'flex items-center gap-4 rounded-xl border border-[#e4e7ec] bg-white p-5 max-[600px]:flex-wrap [&+&]:mt-3 dark:border-(--line) dark:bg-(--surface) dark:text-(--ink) [&_button]:min-h-11 [&_button]:flex-none [&_button]:text-[15px] max-[600px]:[&_button]:w-full',
  accountAvatar:
    'grid size-14 flex-none place-items-center overflow-hidden rounded-full bg-[#eaf2ff] object-cover text-[22px] font-bold text-[#175cd3] [&_img]:size-full [&_img]:object-cover',
  accountInfo:
    'grid min-w-0 flex-1 gap-[5px] [&_strong]:text-[17px] [&_strong]:text-[#101828] [&_strong]:[overflow-wrap:anywhere] dark:[&_strong]:text-(--ink) [&_span]:flex [&_span]:items-center [&_span]:gap-[7px] [&_span]:text-[15px] [&_span]:text-[#475467] [&_span]:[overflow-wrap:anywhere] dark:[&_span]:text-(--ink) [&_small]:text-sm [&_small]:text-[#667085] dark:[&_small]:text-(--muted)',
  dotOn: 'size-2 rounded-full bg-[#12b76a]',
  dotOff: 'size-2 rounded-full bg-[#98a2b3]',
  accountActions: 'flex flex-wrap items-center gap-2',
  settingsError: 'my-3 text-sm text-[#b42318]',
  // Mục điều hướng ở thanh trái (thư mục, tài khoản, nhãn): navBase + navIdle/navActive; avatar nhỏ ghép thêm navAvatar.
  navBase:
    'flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border-0 px-2 py-1.5 text-left text-[13px] dark:hover:bg-(--raised) dark:hover:text-(--blue)',
  navAvatar: '[&_[data-avatar]]:size-[22px] [&_[data-avatar]]:flex-none [&_[data-avatar]]:text-[11px]',
  navIdle: 'bg-transparent text-[#475467] hover:bg-[#f2f4f7] dark:text-(--ink)',
  navActive: 'bg-[#eaf2ff] font-semibold text-[#175cd3] dark:bg-(--blue-soft) dark:text-(--blue)',
  // Lớp phủ tối của hộp thoại tự dựng (không dùng <dialog>).
  overlay: 'fixed inset-0 z-20 grid place-items-center bg-[rgba(17,22,18,.42)] p-4',
  closeX:
    'grid size-[30px] flex-none cursor-pointer place-items-center rounded-lg border-0 bg-transparent p-0 text-[#475467] hover:bg-[#f2f4f7] dark:text-(--muted)',
};
