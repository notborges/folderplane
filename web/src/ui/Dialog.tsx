import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx } from "../lib/cx";
import styles from "./Dialog.module.css";

interface DialogProps {
  label: string;
  onClose: () => void;
  /** Runs before the dialog's own keys; prevent the default to keep Escape from closing. */
  onKeyDown?: ((event: KeyboardEvent<HTMLDivElement>) => void) | undefined;
  className?: string | undefined;
  /** Centred by default; "top" for a palette, whose results grow downward from a fixed field. */
  placement?: "center" | "top";
  children: ReactNode;
}

export function Dialog({ label, onClose, onKeyDown, className, placement = "center", children }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = panel.current;
    if (!element) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const isolated: { element: HTMLElement; inert: boolean }[] = [];
    let active: HTMLElement = element.parentElement ?? element;
    while (active.parentElement && active !== document.body) {
      for (const sibling of active.parentElement.children)
        if (sibling !== active && sibling instanceof HTMLElement) {
          isolated.push({ element: sibling, inert: sibling.inert });
          sibling.inert = true;
        }
      active = active.parentElement;
    }
    if (!element.contains(document.activeElement)) element.focus({ preventScroll: true });
    return () => {
      for (const item of isolated) item.element.inert = item.inert;
      if (opener?.isConnected && !opener.closest("[inert]") && opener.getClientRects().length)
        opener.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className={styles.backdrop} data-placement={placement} onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        ref={panel}
        className={cx(styles.panel, className)}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onKeyDown={(event) => {
          // A child dialog portaled elsewhere still bubbles here through React; its keys are its own.
          if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
          if (event.key === "Tab") {
            const focusable = [
              ...event.currentTarget.querySelectorAll<HTMLElement>(
                "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex='-1'])",
              ),
            ].filter(
              (element) => element.tabIndex >= 0 && element.getClientRects().length > 0 && !element.closest("[inert]"),
            );
            const first = focusable[0],
              last = focusable.at(-1);
            if (!first || !last) {
              event.preventDefault();
              event.currentTarget.focus();
            } else if (
              event.shiftKey &&
              (document.activeElement === first || document.activeElement === event.currentTarget)
            ) {
              event.preventDefault();
              last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first.focus();
            }
          }
          onKeyDown?.(event);
          if (event.defaultPrevented || event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
      >
        {children}
      </div>
    </div>
  );
}
