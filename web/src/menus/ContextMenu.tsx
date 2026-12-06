import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { Menu } from "./Menu";
import type { MenuItem } from "./types";

interface OpenMenu {
  items: MenuItem[];
  anchor: { x: number; y: number };
  label: string;
  restoreFocus: Element | null;
}

interface ContextMenuApi {
  /** Opens a menu at a pointer position or below an element (keyboard). */
  open: (at: { x: number; y: number } | Element, items: MenuItem[], label?: string) => void;
  close: () => void;
}

const ContextMenuContext = createContext<ContextMenuApi | null>(null);

export function ContextMenuProvider({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState<OpenMenu | null>(null);

  const close = useCallback(() => {
    setMenu(current => {
      if (current?.restoreFocus instanceof HTMLElement) current.restoreFocus.focus({ preventScroll: true });
      return null;
    });
  }, []);

  const open = useCallback<ContextMenuApi["open"]>((at, items, label = "Context menu") => {
    if (items.length === 0) return;
    const anchor = at instanceof Element
      ? { x: at.getBoundingClientRect().left, y: at.getBoundingClientRect().bottom + 4 }
      : at;
    setMenu({ items, anchor, label, restoreFocus: document.activeElement });
  }, []);

  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: Event) => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      close();
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [menu, close]);

  const api = useMemo(() => ({ open, close }), [open, close]);
  return (
    <ContextMenuContext.Provider value={api}>
      {children}
      {menu && <Menu items={menu.items} anchor={menu.anchor} label={menu.label} onClose={close} />}
    </ContextMenuContext.Provider>
  );
}

export function useContextMenu(): ContextMenuApi {
  const api = useContext(ContextMenuContext);
  if (!api) throw new Error("useContextMenu must be used inside ContextMenuProvider");
  return api;
}

/** True for the keys that open a context menu from the keyboard. */
export function isContextMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey);
}
