import { useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";
import type { TrashItem } from "../api/operations";
import type { DetailLevel, TrashObject } from "../board/model";
import { ObjectFrame } from "../board/ObjectFrame";
import { useZoomScale } from "../board/zoomScale";
import { FileIcon } from "../files/FileIcon";
import { formatCount, formatModified, formatSize, formatTimestamp } from "../files/format";
import { parentPath, ROOT_PATH } from "../files/paths";
import { isContextMenuKey, useContextMenu } from "../menus/ContextMenu";
import { action, separator, type MenuItem } from "../menus/types";
import { useTrash } from "../operations/trashStore";
import { Button, IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Loading } from "../ui/Loading";
import { useWorkspace } from "../workspace/WorkspaceContext";
import styles from "./TrashFrame.module.css";

interface TrashFrameProps {
  object: TrashObject;
  detail: DetailLevel;
  selected: boolean;
  onClose: (id: string) => void;
}

/** A source's Trash on the board: what was deleted there, to put back or delete for good. */
export function TrashFrame({ object, detail, selected, onClose }: TrashFrameProps) {
  const workspace = useWorkspace();
  const sourceName = workspace.sourceName(object.sourceId);
  const trash = useTrash(object.sourceId);
  const empty = () => void workspace.files.deleteForever(object.sourceId, trash.items, true);
  return (
    <ObjectFrame
      object={object}
      selected={selected}
      detail={detail}
      icon={<Icon name="trash" size="sm" />}
      title="Trash"
      subtitle={sourceName}
      actions={<IconButton icon="close" label="Close" size="small" onClick={() => onClose(object.id)} />}
      menu={() => [action("empty", "Empty Trash…", empty, { icon: "trash", danger: true, disabled: trash.items.length === 0 ? "The Trash is empty" : false })]}
      removeLabel="Close"
    >
      {detail === "full"
        ? <TrashView sourceId={object.sourceId} sourceName={sourceName} items={trash.items} status={trash.status} error={trash.status === "error" ? trash.error : null} onEmpty={empty} />
        : <TrashOverview sourceName={sourceName} count={trash.status === "ready" ? formatCount(trash.items.length, "item", "items") : ""} />}
    </ObjectFrame>
  );
}

/** Zoomed out, names are unreadable: just what it is and how full, sized for the screen. */
function TrashOverview({ sourceName, count }: { sourceName: string; count: string }) {
  const zoomScale = useZoomScale();
  return (
    <div ref={zoomScale} className={styles.overview}>
      <span ref={zoomScale} className={styles.overviewIcon}><Icon name="trash" size="xl" /></span>
      <span ref={zoomScale} className={styles.overviewTitle}>Trash in {sourceName}</span>
      <span ref={zoomScale} className={styles.overviewCount}>{count}</span>
    </div>
  );
}

interface TrashViewProps {
  sourceId: string;
  sourceName: string;
  items: readonly TrashItem[];
  status: "loading" | "ready" | "error";
  error: string | null;
  onEmpty: () => void;
}

function TrashView({ sourceId, sourceName, items, status, error, onEmpty }: TrashViewProps) {
  const workspace = useWorkspace();
  const contextMenu = useContextMenu();
  const listRef = useRef<HTMLDivElement>(null);
  const [selection, setSelection] = useState<{ ids: ReadonlySet<string>; anchor: string | null }>({ ids: new Set(), anchor: null });
  const now = useMemo(() => Date.now(), [items]);
  const chosen = items.filter(item => selection.ids.has(item.id));
  const blocked = workspace.files.readOnlyReason(sourceId);

  const restore = (targets: readonly TrashItem[]) => {
    if (blocked) workspace.notify(blocked, { tone: "warning" });
    else void workspace.files.restore(sourceId, targets);
  };
  const remove = (targets: readonly TrashItem[]) => {
    if (blocked) workspace.notify(blocked, { tone: "warning" });
    else void workspace.files.deleteForever(sourceId, targets);
  };

  function select(item: TrashItem, event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }) {
    setSelection(current => {
      if (event.shiftKey && current.anchor) {
        const a = items.findIndex(entry => entry.id === current.anchor);
        const b = items.findIndex(entry => entry.id === item.id);
        const [from, to] = a <= b ? [a, b] : [b, a];
        return { ids: new Set(items.slice(from, to + 1).map(entry => entry.id)), anchor: current.anchor };
      }
      if (event.metaKey || event.ctrlKey) {
        const ids = new Set(current.ids);
        if (ids.has(item.id)) ids.delete(item.id);
        else ids.add(item.id);
        return { ids, anchor: item.id };
      }
      return { ids: new Set([item.id]), anchor: item.id };
    });
  }

  function menuFor(targets: readonly TrashItem[]): MenuItem[] {
    return [
      action("restore", "Put back", () => restore(targets), { icon: "undo", disabled: blocked ?? false }),
      separator("s1"),
      action("delete", "Delete for good…", () => remove(targets), { icon: "trash", shortcut: "⌘⌫", danger: blocked === null, disabled: blocked ?? false }),
    ];
  }

  function itemAt(target: EventTarget): TrashItem | null {
    const row = target instanceof Element ? target.closest<HTMLElement>("[data-trash-id]") : null;
    return row ? items.find(item => item.id === row.dataset.trashId) ?? null : null;
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    listRef.current?.focus({ preventScroll: true });
    const item = itemAt(event.target);
    if (item) select(item, event);
    else setSelection({ ids: new Set(), anchor: null });
  }

  function handleContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    const item = itemAt(event.target);
    if (!item) return;
    const targets = selection.ids.has(item.id) ? chosen : [item];
    if (!selection.ids.has(item.id)) setSelection({ ids: new Set([item.id]), anchor: item.id });
    contextMenu.open({ x: event.clientX, y: event.clientY }, menuFor(targets), targets.length === 1 ? item.name : `${targets.length} items`);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const command = event.metaKey || event.ctrlKey;
    const index = items.findIndex(item => item.id === selection.anchor);
    const step = (to: number) => {
      const item = items[Math.max(0, Math.min(items.length - 1, to))];
      if (item) select(item, { metaKey: false, ctrlKey: false, shiftKey: event.shiftKey });
    };
    if (isContextMenuKey(event) && chosen.length > 0) contextMenu.open(event.currentTarget, menuFor(chosen), `${chosen.length} items`);
    else if (event.key === "ArrowDown") step(index + 1);
    else if (event.key === "ArrowUp") step(index < 0 ? 0 : index - 1);
    else if (event.key === "a" && command) setSelection({ ids: new Set(items.map(item => item.id)), anchor: selection.anchor });
    else if ((event.key === "Backspace" && command) || event.key === "Delete") remove(chosen);
    else if (event.key === "Escape" && selection.ids.size > 0) setSelection({ ids: new Set(), anchor: null });
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div className={styles.view}>
      {/* Clicked buttons hand focus back to the list, so keys keep working and no ring lingers. */}
      <div
        className={styles.toolbar}
        onMouseDown={event => {
          event.preventDefault();
          listRef.current?.focus({ preventScroll: true });
        }}
      >
        <span className={styles.heading}><Icon name="trash" size="sm" /> Trash</span>
        <Button size="small" icon="undo" disabled={chosen.length === 0} onClick={() => restore(chosen)}>Put back</Button>
        <Button size="small" disabled={chosen.length === 0} onClick={() => remove(chosen)}>Delete for good…</Button>
        <Button size="small" variant="ghost" disabled={items.length === 0} onClick={onEmpty}>Empty Trash…</Button>
      </div>
      <div className={styles.header}>
        <span>Name</span>
        <span className={styles.fromCell}>From</span>
        <span className={styles.whenCell}>Trashed</span>
        <span className={styles.sizeCell}>Size</span>
      </div>
      <div
        ref={listRef}
        className={styles.content}
        data-scroll-area=""
        tabIndex={0}
        role="listbox"
        aria-multiselectable="true"
        aria-label={`Trash in ${sourceName}`}
        onPointerDown={handlePointerDown}
        onDoubleClick={event => {
          const item = itemAt(event.target);
          if (item) restore([item]);
        }}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
      >
        {status === "loading" && items.length === 0 && <Loading />}
        {status === "error" && <p className={styles.message}>{error}</p>}
        {status === "ready" && items.length === 0 && (
          <div className={styles.message}>
            <Icon name="trash" size="xl" />
            <p>The Trash is empty. Deleted items from {sourceName} wait here until you delete them for good.</p>
          </div>
        )}
        {items.map((item, index) => (
          <div
            key={item.id}
            className={styles.row}
            role="option"
            aria-selected={selection.ids.has(item.id)}
            data-trash-id={item.id}
            data-stripe={index % 2 === 1 || undefined}
          >
            <span className={styles.nameCell}>
              <FileIcon entry={{ name: item.name, kind: item.kind }} size={18} />
              <span className={styles.name}>{item.name}</span>
            </span>
            <span className={styles.fromCell} title={item.path}>{parentPath(item.path) === ROOT_PATH ? sourceName : parentPath(item.path)}</span>
            <span className={styles.whenCell} title={formatTimestamp(item.trashedAt)}>{formatModified(item.trashedAt, now)}</span>
            <span className={styles.sizeCell}>{item.kind === "directory" ? "—" : formatSize(item.size)}</span>
          </div>
        ))}
      </div>
      <div className={styles.status}>
        <span>
          {formatCount(items.length, "item", "items")}
          {chosen.length > 0 && ` · ${chosen.length} selected`}
        </span>
        <span>Space comes back when items are deleted for good.</span>
      </div>
    </div>
  );
}
