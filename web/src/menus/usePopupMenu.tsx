import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Menu } from "./Menu";
import type { MenuItem } from "./types";

interface OpenMenu {
  trigger: HTMLElement;
  items: readonly MenuItem[];
  label: string;
  activeId?: string | undefined;
  matchWidth: boolean;
}

/**
 * A menu dropped from a control. It renders at the document root, so dialogs'
 * clipped, blurred panels don't trap it, and hands focus back to the control.
 */
export function usePopupMenu(): {
  open: boolean;
  toggle: (trigger: HTMLElement, menu: Omit<OpenMenu, "trigger" | "matchWidth"> & { matchWidth?: boolean }) => void;
  element: ReactNode;
} {
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const current = useRef<OpenMenu | null>(null);
  current.current = menu;

  const close = useCallback(() => {
    current.current?.trigger.focus({ preventScroll: true });
    setMenu(null);
  }, []);

  const toggle = useCallback<ReturnType<typeof usePopupMenu>["toggle"]>((trigger, next) => {
    if (current.current?.trigger === trigger) setMenu(null);
    else setMenu({ ...next, trigger, matchWidth: next.matchWidth ?? false });
  }, []);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && (menu.trigger.contains(target) || (target instanceof Element && target.closest('[role="menu"]'))))
        return;
      setMenu(null);
    };
    const scrolled = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      setMenu(null);
    };
    const hide = () => setMenu(null);
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("blur", hide);
    window.addEventListener("resize", hide);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("blur", hide);
      window.removeEventListener("resize", hide);
    };
  }, [menu]);

  let element: ReactNode = null;
  if (menu) {
    const rect = menu.trigger.getBoundingClientRect();
    element = createPortal(
      <Menu
        items={menu.items}
        anchor={{ x: rect.left, y: rect.bottom + 4 }}
        label={menu.label}
        activeId={menu.activeId}
        minWidth={menu.matchWidth ? Math.max(160, Math.round(rect.width)) : undefined}
        onClose={close}
      />,
      document.body,
    );
  }
  return { open: menu !== null, toggle, element };
}
