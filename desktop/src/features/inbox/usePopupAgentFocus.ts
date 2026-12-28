import { useEffect, useState, type RefObject } from 'react';

/** Keep the popup's AI context while its controls or the Agent panel have focus. */
export function usePopupAgentFocus(popup: RefObject<HTMLElement | null>) {
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (!active) return;
    const leave = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Node) || popup.current?.contains(target)) return;
      if (target instanceof Element && target.closest('[data-veyra-agent-panel]')) return;
      setActive(false);
    };
    document.addEventListener('focusin', leave);
    document.addEventListener('pointerdown', leave);
    return () => {
      document.removeEventListener('focusin', leave);
      document.removeEventListener('pointerdown', leave);
    };
  }, [active, popup]);
  return { active, activate: () => setActive(true) };
}
