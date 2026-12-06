import { useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { isContextMenuKey, useContextMenu } from "../menus/ContextMenu";
import { separator, type MenuItem } from "../menus/types";
import { cx } from "../lib/cx";
import { IconButton } from "../ui/Button";
import { useBoardInteraction, useFocusedObject } from "./BoardContext";
import { RESIZE_EDGES } from "./geometry";
import type { BoardObject, DetailLevel } from "./model";
import { objectMenu, targetsOf } from "./objectMenu";
import { useZoomScale } from "./zoomScale";
import styles from "./ObjectFrame.module.css";

/** Renaming in place: the label becomes a text field until Enter, Esc or a click elsewhere. */
export interface TitleEditor {
  value: string;
  placeholder: string;
  onCommit: (value: string) => void;
  onCancel: () => void;
}

interface ObjectFrameProps {
  object: BoardObject;
  selected: boolean;
  detail: DetailLevel;
  icon?: ReactNode;
  title: string;
  subtitle?: string | undefined;
  /** Small controls shown in the label on hover, e.g. close. */
  actions?: ReactNode;
  /** This object's own commands; the shared ones (focus, arrange, group, remove) follow them. */
  menu: () => MenuItem[];
  /** What removing this kind of object is called, e.g. "Close frame". */
  removeLabel: string;
  editing?: TitleEditor | undefined;
  /** Extra attributes for the body, such as drop-target markers. */
  bodyProps?: Record<string, string | undefined>;
  children?: ReactNode;
}

const KEY_MOVE = 8;

/** Empty board, including a group's empty area, which behaves like board. */
function isSurface(target: EventTarget): boolean {
  return target instanceof HTMLElement && target.hasAttribute("data-board-surface");
}

/**
 * The shell every board object shares: a label that sits on the board above
 * the content (drag it to move), selection, focus, resize handles and its menu.
 */
export function ObjectFrame({ object, selected, detail, icon, title, subtitle, actions, menu, removeLabel, editing, bodyProps, children }: ObjectFrameProps) {
  const zoomScale = useZoomScale();
  const board = useBoardInteraction();
  const focused = useFocusedObject() === object.id;
  const contextMenu = useContextMenu();

  function fullMenu(): MenuItem[] {
    const own = menu();
    const shared = objectMenu(board, object.id, focused, removeLabel);
    return own.length > 0 ? [...own, separator("shared"), ...shared] : shared;
  }

  function handlePointerDownCapture(event: PointerEvent) {
    if (event.button === 2 || isSurface(event.target)) return;
    board.select(object.id, event.shiftKey ? "toggle" : "keep");
  }

  function handleLabelPointerDown(event: PointerEvent) {
    if (event.button !== 0 || (event.target as Element).closest("button:not([data-label-handle])")) return;
    event.preventDefault();
    // A click selects the object, which already shows; the focus ring is for the keyboard.
    (event.currentTarget as HTMLElement).focus({ preventScroll: true, focusVisible: false } as FocusOptions);
    board.beginMove(object.id, event);
  }

  function openMenu(event: MouseEvent) {
    // A right-click on a group's empty area is a right-click on the board.
    if (isSurface(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    board.select(object.id, "keep");
    contextMenu.open({ x: event.clientX, y: event.clientY }, fullMenu(), title);
  }

  function handleLabelKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const step = event.shiftKey ? KEY_MOVE * 4 : KEY_MOVE;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (move) {
      event.preventDefault();
      board.select(object.id, "keep");
      board.nudge(object.id, move[0], move[1]);
      return;
    }
    if (event.key === "Enter") board.toggleFocus(object.id);
    else if (event.key === "Delete" || event.key === "Backspace") board.remove(targetsOf(board, object.id));
    else if (isContextMenuKey(event)) contextMenu.open(event.currentTarget, fullMenu(), title);
    else return;
    event.preventDefault();
  }

  return (
    <div
      className={styles.object}
      data-kind={object.kind}
      data-selected={selected || undefined}
      data-detail={detail}
      onPointerDownCapture={handlePointerDownCapture}
      onContextMenu={openMenu}
    >
      <div ref={zoomScale} className={styles.label}>
        <div className={styles.tab}>
          {editing ? (
            <TitleField editor={editing} />
          ) : (
            <button
              type="button"
              className={styles.handle}
              data-label-handle=""
              aria-label={`${title}${subtitle ? `, ${subtitle}` : ""}. Drag or use arrow keys to move.`}
              onPointerDown={handleLabelPointerDown}
              onDoubleClick={() => board.toggleFocus(object.id)}
              onKeyDown={handleLabelKeyDown}
              onContextMenu={openMenu}
            >
              {icon && <span className={styles.icon}>{icon}</span>}
              <span className={styles.title}>{title}</span>
              {subtitle && <span className={styles.subtitle}>{subtitle}</span>}
            </button>
          )}
          <span className={styles.actions}>
            <IconButton
              icon={focused ? "restore" : "maximize"}
              label={focused ? "Exit focus" : "Focus"}
              shortcut={focused ? "esc" : "↵"}
              size="small"
              onClick={() => board.toggleFocus(object.id)}
            />
            {actions}
          </span>
        </div>
      </div>

      <div ref={zoomScale} className={styles.body} {...bodyProps}>
        {children}
      </div>

      {selected && detail === "full" && RESIZE_EDGES.map(edge => (
        <div
          key={edge}
          ref={zoomScale}
          className={cx(styles.resize, styles[edge])}
          aria-hidden="true"
          onPointerDown={event => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            board.beginResize(object.id, edge, event);
          }}
        />
      ))}
    </div>
  );
}

function TitleField({ editor }: { editor: TitleEditor }) {
  const [value, setValue] = useState(editor.value);
  return (
    <input
      className={styles.titleField}
      value={value}
      placeholder={editor.placeholder}
      aria-label={editor.placeholder}
      autoFocus
      onChange={event => setValue(event.target.value)}
      onFocus={event => event.currentTarget.select()}
      onBlur={() => editor.onCommit(value)}
      onPointerDown={event => event.stopPropagation()}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter") editor.onCommit(value);
        else if (event.key === "Escape") editor.onCancel();
        else return;
        event.preventDefault();
      }}
    />
  );
}
