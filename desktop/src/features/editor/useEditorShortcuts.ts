import { useEffect, useRef } from 'react';

export interface EditorShortcutHandlers {
  undo: () => void;
  redo: () => void;
  split: () => void;
  remove: () => void;
  togglePlay: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"));
}

/** BR-006: document-level shortcuts, ignored while typing or when a modal dialog is open. */
export function useEditorShortcuts(handlers: EditorShortcutHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTypingTarget(event.target) || document.querySelector("[aria-modal='true']")) return;
      const mod = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const run = (action: () => void) => {
        event.preventDefault();
        action();
      };
      if (mod && !event.altKey && key === 'z') return run(event.shiftKey ? latest.current.redo : latest.current.undo);
      if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'y') return run(latest.current.redo);
      if (mod && !event.shiftKey && !event.altKey && key === 'b') return run(latest.current.split);
      if (mod || event.altKey) return;
      if (event.key === 'Delete' || event.key === 'Backspace') return run(latest.current.remove);
      if (event.key === ' ' && !(event.target instanceof HTMLElement && event.target.closest('button, a')))
        return run(latest.current.togglePlay);
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
