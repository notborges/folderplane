import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Source } from "../api/sources";
import { LIST_ROW_HEIGHT } from "../frames/entryLayout";
import { PathBar } from "../frames/PathBar";
import { useVirtualList } from "../frames/useVirtualList";
import { IconButton } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Loading } from "../ui/Loading";
import { FileIcon } from "./FileIcon";
import { parentPath, ROOT_PATH } from "./paths";
import type { Entry } from "./types";
import type { SourceBrowserState } from "./useSourceBrowser";
import styles from "./SourceBrowser.module.css";

interface SourceBrowserProps {
  browser: SourceBrowserState;
  sources: readonly Source[];
  sourceName: (id: string) => string;
  emptyMessage: ReactNode;
  onChoose: (path?: string) => void;
  onSourceChange?: (sourceId: string) => void;
  disabledEntry?: (entry: Entry) => boolean;
  showReadOnly?: boolean;
}

/** Shared source picker, path bar, and virtualized single-selection listing. */
export function SourceBrowser({ browser, sources, sourceName, emptyMessage, onChoose, onSourceChange, disabledEntry, showReadOnly = false }: SourceBrowserProps) {
  const { sourceId, path, listing, entries, selected, selectedEntry, navigate, select } = browser;
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [editingPath, setEditingPath] = useState(false);
  const range = useVirtualList(list, { count: entries.length, rowHeight: LIST_ROW_HEIGHT });
  const selectedIndex = entries.findIndex(entry => entry.path === selected);

  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = 0;
  }, [sourceId, path]);

  // Keep the active option rendered even when selection moves past the viewport.
  useLayoutEffect(() => {
    const element = list.current;
    if (!element || selectedIndex < 0) return;
    const top = selectedIndex * LIST_ROW_HEIGHT;
    if (top < element.scrollTop) element.scrollTop = top;
    else if (top + LIST_ROW_HEIGHT > element.scrollTop + element.clientHeight) element.scrollTop = top + LIST_ROW_HEIGHT - element.clientHeight;
  }, [selectedIndex]);

  function activate(entry: Entry) {
    if (disabledEntry?.(entry)) return;
    if (entry.kind === "directory") navigate(sourceId, entry.path);
    else onChoose(entry.path);
  }

  function handleKey(event: KeyboardEvent) {
    const command = event.metaKey || event.ctrlKey;
    if (event.key === "ArrowDown" && command) {
      if (selectedEntry?.kind === "directory") activate(selectedEntry);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp" || event.key === "Home" || event.key === "End") {
      const target = event.key === "Home" ? 0 : event.key === "End" ? entries.length - 1
        : event.key === "ArrowDown" ? selectedIndex + 1 : Math.max(0, selectedIndex - 1);
      const next = entries[Math.max(0, Math.min(entries.length - 1, target))];
      if (next) select(next.path);
    } else if (event.key === "ArrowRight" && selectedEntry?.kind === "directory") activate(selectedEntry);
    else if ((event.key === "ArrowLeft" || event.key === "Backspace") && path !== ROOT_PATH) navigate(sourceId, parentPath(path));
    else if (event.key === "Enter") onChoose();
    else if (event.key.toLowerCase() === "g" && command && event.shiftKey) setEditingPath(true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return (
    <div className={styles.body}>
      <nav className={styles.sources} aria-label="Sources">
        {sources.filter(source => source.status !== "disabled").map(source => (
          <button
            key={source.id}
            type="button"
            className={styles.source}
            aria-current={source.id === sourceId || undefined}
            disabled={source.status !== "ok"}
            title={source.status !== "ok" ? `${source.name} is offline` : showReadOnly && source.readOnly ? `${source.name} is read-only` : undefined}
            onClick={() => onSourceChange ? onSourceChange(source.id) : navigate(source.id, ROOT_PATH)}
          >
            <Icon name={source.status === "ok" ? "drive" : "alert"} size="md" />
            <span className={styles.sourceName}>{source.name}</span>
            {showReadOnly && source.readOnly && <Icon name="lock" size="xs" className={styles.lock} />}
          </button>
        ))}
      </nav>
      <div className={styles.folder}>
        <div className={styles.toolbar}>
          <IconButton icon="arrowUp" label="Enclosing folder" size="small" disabled={path === ROOT_PATH} onClick={() => navigate(sourceId, parentPath(path))} />
          <PathBar
            sourceId={sourceId}
            sourceName={sourceName(sourceId)}
            path={path}
            onNavigate={path => navigate(sourceId, path)}
            editing={editingPath}
            onEditingChange={editing => {
              setEditingPath(editing);
              if (!editing) list.current?.focus({ preventScroll: true });
            }}
          />
        </div>
        <div ref={list} className={styles.list} role="listbox" aria-label="Folder contents" tabIndex={0} autoFocus data-scroll-area="" onKeyDown={handleKey}
          aria-activedescendant={selectedIndex >= range.start && selectedIndex < range.end ? `${id}-${selectedIndex}` : undefined}>
          {listing.status === "loading" && <Loading />}
          {listing.status === "error" && <p className={styles.empty}>{listing.error}</p>}
          {listing.status === "ready" && entries.length === 0 && <p className={styles.empty}>{emptyMessage}</p>}
          <div style={{ height: range.totalHeight, position: "relative" }}>
            {entries.slice(range.start, range.end).map((entry, offset) => {
              const index = range.start + offset;
              const disabled = disabledEntry?.(entry) ?? false;
              return (
                <div key={entry.path} id={`${id}-${index}`} className={styles.row} role="option" aria-selected={entry.path === selected} aria-disabled={disabled}
                  style={{ top: index * LIST_ROW_HEIGHT, height: LIST_ROW_HEIGHT }}
                  onClick={() => select(entry.path)} onDoubleClick={() => activate(entry)}>
                  <FileIcon entry={entry} size={16} />
                  <span className={styles.name}>{entry.name}</span>
                  {entry.kind === "directory" && <Icon name="chevronRight" size="sm" className={styles.chevron} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
