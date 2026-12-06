import { useEffect, useRef } from "react";

/**
 * Returns focus to wherever it was when the component mounted, once it
 * unmounts, as a dialog should. Call `forget()` when the component hands focus
 * somewhere new itself, e.g. a command that opens something else.
 */
export function useRestoreFocus(): { forget: () => void } {
  const previous = useRef<Element | null>(document.activeElement);
  useEffect(() => () => {
    if (previous.current instanceof HTMLElement) previous.current.focus({ preventScroll: true });
  }, []);
  return { forget: () => { previous.current = null; } };
}
