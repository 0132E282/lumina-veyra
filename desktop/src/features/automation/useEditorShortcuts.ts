import { useEffect } from 'react';

type Options = {
  enabled: boolean;
  onUndo: () => void;
  onRedo: () => void;
  /** `nodeId` là node đang giữ focus, nếu có. */
  onDelete: (nodeId?: string) => void;
};

/** ⌘Z / ⇧⌘Z và Delete trong trình sửa; bỏ qua khi đang gõ hoặc đang mở hộp thoại. */
export function useEditorShortcuts({ enabled, onUndo, onRedo, onDelete }: Options) {
  useEffect(() => {
    if (!enabled) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target instanceof Element ? event.target : null;
      if (event.defaultPrevented || target?.closest('input,textarea,select,[contenteditable="true"]')) return;
      if ([...document.querySelectorAll('[role="dialog"]')].some((dialog) => dialog.getClientRects().length)) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
      } else if (
        (event.key === 'Delete' || event.key === 'Backspace') &&
        !(event.metaKey || event.ctrlKey || event.altKey || event.repeat)
      ) {
        event.preventDefault();
        onDelete(target?.closest<HTMLElement>('[data-node]')?.dataset.node);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });
}
