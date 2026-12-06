import {
  useEffect, useId, useLayoutEffect, useMemo, useRef, useState,
} from "react";
import { THUMB_SIZE, type FolderObject, type ViewMode } from "../board/model";
import { useDateStyle } from "../files/dateStyle";
import { formatCount, formatSize } from "../files/format";
import { folderName } from "../files/paths";
import { listingProblem } from "../files/referenceProblem";
import { nextSort } from "../files/sort";
import { useContextMenu } from "../menus/ContextMenu";
import { IconButton, Button } from "../ui/Button";
import { Icon } from "../ui/Icon";
import { Loading } from "../ui/Loading";
import { SegmentedControl, type SegmentOption } from "../ui/SegmentedControl";
import { Slider } from "../ui/Slider";
import { IncomingItems, useMovingPaths } from "../operations/IncomingItems";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { EntryGrid } from "./EntryGrid";
import { entryRect, fittingColumns, gridMetrics, rowHeightFor, type EntryLayout } from "./entryLayout";
import { EntryList, ListHeader } from "./EntryList";
import { columnsMenu, folderMenu } from "./folderMenus";
import { getFrameState } from "./frameState";
import { PathBar } from "./PathBar";
import { ReferenceMessage } from "./ReferenceMessage";
import type { FolderController } from "./useFolderController";
import { useFolderEditing } from "./useFolderEditing";
import { useFolderInteractions } from "./useFolderInteractions";
import { useVirtualList } from "./useVirtualList";
import styles from "./FolderView.module.css";

const VIEW_OPTIONS: readonly SegmentOption<ViewMode>[] = [
  { value: "list", label: "List", icon: "list", shortcut: "⌥⌘1" },
  { value: "grid", label: "Thumbnails", icon: "grid", shortcut: "⌥⌘2" },
];

interface FolderViewProps {
  controller: FolderController;
  onChange: (patch: Partial<FolderObject>) => void;
  onClose: () => void;
}

/** The interactive inside of a folder frame at full detail. */
export function FolderView({ controller, onChange, onClose }: FolderViewProps) {
  const { object, listing, entries, state } = controller;
  const workspace = useWorkspace();
  const contextMenu = useContextMenu();
  const scrollRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const idPrefix = useId();
  const sourceName = workspace.sourceName(object.sourceId);
  const readOnly = workspace.source(object.sourceId)?.readOnly ?? true;

  const range = useVirtualList(scrollRef, {
    count: entries.length,
    rowHeight: rowHeightFor(object.view, object.thumbSize),
    ...(object.view === "grid" ? { minColumnWidth: gridMetrics(object.thumbSize).minColumnWidth } : {}),
  });
  const layout: EntryLayout = { view: object.view, columns: range.columns, width: range.width, rowHeight: rowHeightFor(object.view, object.thumbSize) };
  const dates = useDateStyle();
  const [editingPath, setEditingPath] = useState(false);
  const shownColumns = fittingColumns(object.columns, range.width);
  const selected = state.selectionPath === object.path ? state.selected : new Set<string>();
  const focusIndex = state.focus ? entries.findIndex(entry => entry.path === state.focus) : -1;
  // Relative dates ("2 hours ago") are computed against one clock per listing.
  const now = useMemo(() => Date.now(), [listing.entries]);

  const moving = useMovingPaths(object.sourceId);

  // Restore the scroll position when the frame remounts or changes folder.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = getFrameState(object.id, object.path).scrollTop;
  }, [object.id, object.path]);

  // Remember it when the frame unmounts (for example, culled offscreen).
  const saveScroll = useRef(controller.setScrollTop);
  saveScroll.current = controller.setScrollTop;
  useEffect(() => {
    const element = scrollRef.current;
    return () => {
      if (element) saveScroll.current(element.scrollTop);
    };
  }, []);

  // Keep the keyboard focus in view.
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || focusIndex < 0 || layout.width === 0) return;
    const cell = entryRect(layout, focusIndex);
    if (cell.y < element.scrollTop) element.scrollTop = cell.y;
    else if (cell.y + cell.height > element.scrollTop + element.clientHeight) element.scrollTop = cell.y + cell.height - element.clientHeight;
  }, [focusIndex, layout.view, layout.columns, layout.width]);

  const { edits, rename } = useFolderEditing(controller, scrollRef);
  const interactions = useFolderInteractions({ controller, scrollRef, filterRef, layout, selected, focusIndex, idPrefix, edits, onChange, onEditPath: setEditingPath });
  const { marquee, handlePointerDown, handleDoubleClick, handleAuxClick, handleContextMenu, handleKeyDown } = interactions;

  const selectedFiles = controller.selectedEntries.filter(entry => entry.kind !== "directory");
  const activeDescendant = focusIndex >= range.start && focusIndex < range.end ? `${idPrefix}-${focusIndex}` : undefined;
  const viewProps = {
    entries,
    start: range.start,
    end: range.end,
    offsetTop: range.offsetTop,
    totalHeight: range.totalHeight,
    selected,
    focus: state.focus,
    idPrefix,
    sourceId: object.sourceId,
    now,
    rename,
    moving,
  };

  return (
    <div className={styles.view}>
      <div className={styles.toolbar}>
        <div className={styles.navigation}>
          <IconButton icon="arrowLeft" label="Back" shortcut="⌘[" size="small" disabled={state.back.length === 0} onClick={controller.back} />
          <IconButton icon="arrowRight" label="Forward" shortcut="⌘]" size="small" disabled={state.forward.length === 0} onClick={controller.forward} />
          <IconButton icon="arrowUp" label="Enclosing folder" shortcut="⌘↑" size="small" disabled={object.path === "."} onClick={controller.up} />
        </div>
        <PathBar
          sourceId={object.sourceId}
          sourceName={sourceName}
          path={object.path}
          onNavigate={controller.navigate}
          editing={editingPath}
          onEditingChange={editing => {
            setEditingPath(editing);
            if (!editing) scrollRef.current?.focus({ preventScroll: true });
          }}
        />
        <label className={styles.filter} data-active={state.filter ? "" : undefined}>
          <Icon name="search" size="sm" />
          <input
            ref={filterRef}
            type="search"
            value={state.filter}
            placeholder="Filter"
            aria-label={`Filter ${sourceName}`}
            spellCheck={false}
            onChange={event => controller.setFilter(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape") {
                controller.setFilter("");
                scrollRef.current?.focus();
              } else if (event.key === "ArrowDown" || event.key === "Enter") {
                event.preventDefault();
                scrollRef.current?.focus();
                if (event.key === "ArrowDown" || !state.focus) controller.step(1, false);
              } else return;
              event.stopPropagation();
            }}
          />
        </label>
        <SegmentedControl label="View" value={object.view} options={VIEW_OPTIONS} onChange={view => onChange({ view })} />
        <IconButton
          icon="more"
          label="Folder options"
          size="small"
          onClick={event => contextMenu.open(event.currentTarget, folderMenu(controller, workspace, onChange, edits), sourceName)}
        />
      </div>

      {object.view === "list" && (
        <ListHeader
          sort={object.sort}
          shown={shownColumns}
          widths={object.columns.widths}
          onSort={key => onChange({ sort: nextSort(object.sort, key) })}
          onResize={(column, width) => onChange({ columns: { ...object.columns, widths: { ...object.columns.widths, [column]: width } } })}
          onMenu={at => contextMenu.open(at, columnsMenu(object, onChange), "Columns")}
        />
      )}

      <div
        ref={scrollRef}
        className={styles.content}
        data-scroll-area=""
        tabIndex={0}
        role="listbox"
        aria-multiselectable="true"
        aria-label={`Contents of ${sourceName}${object.path === "." ? "" : ` / ${object.path}`}`}
        aria-activedescendant={activeDescendant}
        onPointerDown={handlePointerDown}
        onDoubleClick={handleDoubleClick}
        onAuxClick={handleAuxClick}
        onContextMenu={handleContextMenu}
        onKeyDown={handleKeyDown}
        onBlur={interactions.cancelRenameClick}
      >
        {entries.length > 0 && (object.view === "grid"
          ? <EntryGrid {...viewProps} columns={range.columns} thumbSize={object.thumbSize} />
          : <EntryList {...viewProps} shown={shownColumns} widths={object.columns.widths} dates={dates} />)}
        {entries.length === 0 && <FolderMessage controller={controller} onClose={onClose} />}
        {marquee && (
          <div className={styles.marquee} style={{ left: marquee.x, top: marquee.y, width: marquee.width, height: marquee.height }} />
        )}
      </div>

      <IncomingItems key={`${object.sourceId}:${object.path}`} sourceId={object.sourceId} path={object.path} onArrived={controller.refresh} />

      <div className={styles.status} aria-live="polite">
        <span>
          {state.filter
            ? `${formatCount(entries.length, "match", "matches")} of ${controller.totalCount}`
            : formatCount(controller.totalCount, "item", "items")}
          {controller.selectedEntries.length > 0 && ` · ${controller.selectedEntries.length} selected`}
          {selectedFiles.length > 0 && ` · ${formatSize(selectedFiles.reduce((sum, entry) => sum + entry.size, 0))}`}
        </span>
        <span className={styles.statusEnd}>
          {!listing.complete && listing.status === "ready" && "Loading more…"}
          {object.view === "grid" && (
            <Slider
              label="Thumbnail size"
              min={THUMB_SIZE.min}
              max={THUMB_SIZE.max}
              value={object.thumbSize}
              onChange={thumbSize => onChange({ thumbSize })}
            />
          )}
          {readOnly && <span className={styles.readOnly} title="This source is read-only"><Icon name="lock" size="xs" /> Read-only</span>}
        </span>
      </div>
    </div>
  );
}

function FolderMessage({ controller, onClose }: { controller: FolderController; onClose: () => void }) {
  const { listing, state, object } = controller;
  const workspace = useWorkspace();
  if (listing.status === "loading") return <Loading />;
  const problem = listingProblem(listing);
  if (problem) {
    const sourceName = workspace.sourceName(object.sourceId);
    return (
      <ReferenceMessage
        problem={problem}
        kind="folder"
        name={folderName(object.path, sourceName)}
        sourceId={object.sourceId}
        sourceName={sourceName}
        path={object.path}
        actions={{ onLocate: () => workspace.locate(object.id), onRetry: controller.refresh, onRemove: onClose, removeLabel: "Close frame" }}
      />
    );
  }
  if (listing.status === "error") {
    return (
      <div className={styles.message}>
        <Icon name="alert" size="xl" />
        <p>{listing.error}</p>
        <div className={styles.messageActions}>
          <Button onClick={controller.refresh}>Try again</Button>
          {object.path !== "." && <Button variant="ghost" onClick={controller.up}>Enclosing folder</Button>}
        </div>
      </div>
    );
  }
  if (state.filter) return <p className={styles.message}>Nothing here matches “{state.filter}”.</p>;
  if (controller.totalCount > 0) return <p className={styles.message}>Only hidden files are here. Show them from the folder menu.</p>;
  return <p className={styles.message}>This folder is empty.</p>;
}
