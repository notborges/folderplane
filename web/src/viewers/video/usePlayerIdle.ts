import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

const IDLE_MS = 2200;

/**
 * Whether the pointer has rested (or left) long enough to hide the controls.
 * Only counts while enabled, which is while playing with nothing open.
 */
export function usePlayerIdle(root: RefObject<HTMLDivElement | null>, enabled: boolean): boolean {
  const [idle, setIdle] = useState(false);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const timer = useRef(0);

  const wake = useCallback(() => {
    setIdle(false);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(function rest() {
      // A pointer resting on the controls is using them.
      if (root.current?.querySelector("[data-bar]:hover")) timer.current = window.setTimeout(rest, IDLE_MS);
      else if (enabledRef.current) setIdle(true);
    }, IDLE_MS);
  }, [root]);

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const leave = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      window.clearTimeout(timer.current);
      if (enabledRef.current) setIdle(true);
    };
    element.addEventListener("pointermove", wake);
    element.addEventListener("pointerdown", wake);
    element.addEventListener("keydown", wake);
    element.addEventListener("pointerleave", leave);
    return () => {
      window.clearTimeout(timer.current);
      element.removeEventListener("pointermove", wake);
      element.removeEventListener("pointerdown", wake);
      element.removeEventListener("keydown", wake);
      element.removeEventListener("pointerleave", leave);
    };
  }, [root, wake]);

  // Starting or stopping counts as a fresh moment of activity.
  useEffect(wake, [enabled, wake]);

  return idle;
}
