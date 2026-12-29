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

function shortcutFor(event: KeyboardEvent): keyof EditorShortcutHandlers | null {
  const key = event.key.toLowerCase();
  if (event.ctrlKey && !event.metaKey && !event.shiftKey && key === 'y') return 'redo';
  if (event.metaKey || event.ctrlKey) return modifiedShortcut(key, event);
  if (event.altKey) return null;
  if (event.key === 'Delete' || event.key === 'Backspace') return 'remove';
  if (event.key === ' ' && !(event.target instanceof HTMLElement && event.target.closest('button, a')))
    return 'togglePlay';
  return null;
}

function modifiedShortcut(key: string, event: KeyboardEvent): keyof EditorShortcutHandlers | null {
  if (event.altKey) return null;
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'b' && !event.shiftKey) return 'split';
  return null;
}

/** BR-006: document-level shortcuts, ignored while typing or when a modal dialog is open. */
export function useEditorShortcuts(handlers: EditorShortcutHandlers) {
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if (isTypingTarget(event.target) || document.querySelector("[aria-modal='true']")) return;
      const action = shortcutFor(event);
      if (!action) return;
      event.preventDefault();
      latest.current[action]();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);
}
