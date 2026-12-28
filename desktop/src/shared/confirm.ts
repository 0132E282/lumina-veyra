import { ui } from '@/components/ui';

/** Hộp xác nhận trong app. Cửa sổ desktop không hiện `window.confirm` (trả về false ngay), nên dùng `<dialog>`. */
export function confirmDialog(message: string): Promise<boolean> {
  const dialog = document.createElement('dialog');
  dialog.className =
    'max-h-[80vh] w-[min(440px,calc(100vw-32px))] overflow-y-auto rounded-2xl border border-(--line) bg-(--surface) p-5 text-(--ink) shadow-2xl backdrop:bg-black/50';
  const text = document.createElement('p');
  text.className = 'm-0 text-sm leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]';
  text.textContent = message;
  const actions = document.createElement('form');
  actions.method = 'dialog';
  actions.className = 'mt-5 flex justify-end gap-2';
  const button = (label: string, value: string, className: string) => {
    const item = document.createElement('button');
    item.value = value;
    item.className = className;
    item.textContent = label;
    return item;
  };
  actions.append(
    button('Hủy', '', ui.btnSecondary),
    button('Đồng ý', 'ok', `${ui.button} ${ui.btnPrimaryTone}`),
  );
  dialog.append(text, actions);
  document.body.append(dialog);
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      dialog.remove();
      resolve(dialog.returnValue === 'ok');
    });
    dialog.showModal();
  });
}
