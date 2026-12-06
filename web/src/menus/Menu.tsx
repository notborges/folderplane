import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { cx } from "../lib/cx";
import { Icon } from "../ui/Icon";
import { isInteractive, type MenuItem } from "./types";
import styles from "./Menu.module.css";

interface MenuProps {
  items: readonly MenuItem[];
  /** Screen position of the menu's preferred top-left corner. */
  anchor: { x: number; y: number };
  /** For submenus: the parent item's rect, so the menu can flip to the other side. */
  parentRect?: DOMRect;
  label?: string;
  onClose: () => void;
  /** Submenus return focus to their parent instead of closing everything. */
  onCloseSubmenu?: () => void;
  autoFocus?: boolean;
  /** The item highlighted on open, as a select's current value. */
  activeId?: string | undefined;
  /** At least as wide as the control that opened it. */
  minWidth?: number | undefined;
}

const EDGE = 8;
const TYPEAHEAD_RESET_MS = 700;

/** A keyboard-operable menu that keeps itself on screen. */
export function Menu({ items, anchor, parentRect, label, onClose, onCloseSubmenu, autoFocus = true, activeId, minWidth }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(anchor);
  const [activeIndex, setActiveIndex] = useState(() => items.findIndex(item => item.id === activeId && isInteractive(item)));
  const [openSubmenu, setOpenSubmenu] = useState<{ index: number; rect: DOMRect } | null>(null);
  const typeahead = useRef({ text: "", time: 0 });

  useLayoutEffect(() => {
    const menu = ref.current;
    if (!menu) return;
    // Layout size, not the on-screen rect: the menu opens scaled down by its entrance animation.
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    let x = anchor.x;
    let y = anchor.y;
    if (x + width > window.innerWidth - EDGE) x = parentRect ? parentRect.left - width + 4 : window.innerWidth - width - EDGE;
    if (y + height > window.innerHeight - EDGE) y = Math.max(EDGE, window.innerHeight - height - EDGE);
    setPosition({ x: Math.max(EDGE, x), y: Math.max(EDGE, y) });
  }, [anchor.x, anchor.y, parentRect]);

  useEffect(() => {
    if (autoFocus) ref.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  function itemElement(index: number): HTMLElement | null {
    return ref.current?.querySelector<HTMLElement>(`[data-index="${index}"]`) ?? null;
  }

  function move(delta: number, from = activeIndex) {
    const count = items.length;
    for (let step = 1; step <= count; step += 1) {
      const index = (from + delta * step + count * 2) % count;
      const item = items[index];
      if (item && isInteractive(item)) {
        setActiveIndex(index);
        return;
      }
    }
  }

  function openSubmenuAt(index: number) {
    const element = itemElement(index);
    if (element) setOpenSubmenu({ index, rect: element.getBoundingClientRect() });
  }

  function activate(index: number) {
    const item = items[index];
    if (!item || !isInteractive(item)) return;
    if (item.type === "submenu") {
      openSubmenuAt(index);
      return;
    }
    onClose();
    item.onSelect();
  }

  function handleKeyDown(event: KeyboardEvent) {
    switch (event.key) {
      case "ArrowDown": move(1); break;
      case "ArrowUp": move(-1); break;
      case "Home": move(1, -1); break;
      case "End": move(-1, 0); break;
      case "ArrowRight":
        if (items[activeIndex]?.type === "submenu") openSubmenuAt(activeIndex);
        break;
      case "ArrowLeft":
        if (onCloseSubmenu) onCloseSubmenu();
        break;
      case "Enter":
      case " ":
        activate(activeIndex);
        break;
      case "Escape":
        if (onCloseSubmenu) onCloseSubmenu();
        else onClose();
        break;
      case "Tab":
        onClose();
        break;
      default: {
        if (event.key.length !== 1 || event.metaKey || event.ctrlKey) return;
        const buffer = typeahead.current;
        if (event.timeStamp - buffer.time > TYPEAHEAD_RESET_MS) buffer.text = "";
        buffer.text += event.key.toLocaleLowerCase();
        buffer.time = event.timeStamp;
        const match = items.findIndex(item => isInteractive(item) && item.label.toLocaleLowerCase().startsWith(buffer.text));
        if (match >= 0) setActiveIndex(match);
      }
    }
    event.preventDefault();
    event.stopPropagation();
  }

  const submenuItem = openSubmenu ? items[openSubmenu.index] : undefined;

  return (
    <>
      <div
        ref={ref}
        className={styles.menu}
        role="menu"
        aria-label={label}
        tabIndex={-1}
        // Grows from the pointer (or the parent item), wherever the menu had to move to stay on screen.
        style={{ left: position.x, top: position.y, minWidth, transformOrigin: `${anchor.x - position.x}px ${anchor.y - position.y}px` }}
        onKeyDown={handleKeyDown}
        onContextMenu={event => event.preventDefault()}
        aria-activedescendant={activeIndex >= 0 ? `menu-item-${items[activeIndex]?.id}` : undefined}
      >
        {items.map((item, index) => {
          if (item.type === "separator") return <div key={item.id} className={styles.separator} role="separator" />;
          if (item.type === "label") return <div key={item.id} className={styles.label} role="presentation">{item.label}</div>;
          const disabled = "disabled" in item && Boolean(item.disabled);
          const reason = "disabled" in item && typeof item.disabled === "string" ? item.disabled : undefined;
          return (
            <div
              key={item.id}
              id={`menu-item-${item.id}`}
              data-index={index}
              role={item.type === "check" ? "menuitemcheckbox" : "menuitem"}
              aria-checked={item.type === "check" ? item.checked : undefined}
              aria-disabled={disabled || undefined}
              aria-haspopup={item.type === "submenu" ? "menu" : undefined}
              aria-expanded={item.type === "submenu" ? openSubmenu?.index === index : undefined}
              className={cx(styles.item, index === activeIndex && styles.active, item.type === "action" && item.danger && styles.danger)}
              title={reason}
              onPointerEnter={() => {
                setActiveIndex(disabled ? -1 : index);
                if (item.type === "submenu" && !disabled) openSubmenuAt(index);
                else setOpenSubmenu(null);
              }}
              onClick={() => activate(index)}
            >
              <span className={styles.icon}>
                {item.type === "check" ? item.checked && <Icon name="check" size="sm" /> : item.icon && <Icon name={item.icon} size="md" />}
              </span>
              <span className={styles.text}>{item.label}</span>
              {reason && <span className={styles.hint}>{reason}</span>}
              {item.type !== "submenu" && item.shortcut && !reason && <kbd className={styles.shortcut}>{item.shortcut}</kbd>}
              {item.type === "submenu" && <Icon name="chevronRight" size="sm" className={styles.chevron} />}
            </div>
          );
        })}
      </div>
      {openSubmenu && submenuItem?.type === "submenu" && (
        <Menu
          items={submenuItem.items}
          anchor={{ x: openSubmenu.rect.right - 4, y: openSubmenu.rect.top - 5 }}
          parentRect={openSubmenu.rect}
          label={submenuItem.label}
          onClose={onClose}
          onCloseSubmenu={() => {
            setOpenSubmenu(null);
            ref.current?.focus({ preventScroll: true });
          }}
        />
      )}
    </>
  );
}
