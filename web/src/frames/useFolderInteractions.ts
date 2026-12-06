import { useEffect, useRef, type KeyboardEvent, type MouseEvent, type PointerEvent, type RefObject } from "react";
import type { FolderObject } from "../board/model";
import type { Entry } from "../files/types";
import { isContextMenuKey, useContextMenu } from "../menus/ContextMenu";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { entriesInRect, type EntryLayout } from "./entryLayout";
import { entryMenu, folderMenu, type FolderEdits } from "./folderMenus";
import { getFrameState } from "./frameState";
import { clickModeFor, findTypeahead } from "./selection";
import type { FolderController } from "./useFolderController";
import { useMarquee } from "./useMarquee";

const TYPEAHEAD_RESET_MS = 700;
/** A second click on a selected name renames it, unless it turns into a double-click. */
const RENAME_CLICK_MS = 500;
/** A context menu this soon after a touch press came from a long-press. */
const TOUCH_MENU_MS = 1500;

/** Shift+0/1/2 zoom the board (see Board.tsx); typeahead must let them through. */
function isBoardShortcut(event: KeyboardEvent): boolean {
  return event.shiftKey && /^Digit[0-2]$/.test(event.code);
}

interface FolderInteractions {
  controller: FolderController;
  scrollRef: RefObject<HTMLDivElement | null>;
  filterRef: RefObject<HTMLInputElement | null>;
  layout: EntryLayout;
  selected: ReadonlySet<string>;
  focusIndex: number;
  idPrefix: string;
  edits: FolderEdits;
  onChange: (patch: Partial<FolderObject>) => void;
  onEditPath: (editing: boolean) => void;
}

/** Pointer and keyboard interaction share one selection and file-action contract. */
export function useFolderInteractions({ controller, scrollRef, filterRef, layout, selected, focusIndex, idPrefix, edits, onChange, onEditPath }: FolderInteractions) {
  const { object, entries, state } = controller;
  const workspace = useWorkspace();
  const contextMenu = useContextMenu();
  const sourceName = workspace.sourceName(object.sourceId);
  const { rename: startRename, trash: trashItems, newFolder, copy: copyItems, duplicate: duplicateItems, paste } = edits;
  const renameTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const typeahead = useRef({ query: "", timer: undefined as ReturnType<typeof setTimeout> | undefined });
  useEffect(() => () => {
    clearTimeout(renameTimer.current);
    clearTimeout(typeahead.current.timer);
  }, []);

  const marqueeBase = useRef<ReadonlySet<string>>(new Set());
  // On touch, a long-press starts selecting: until the selection is empty
  // again, taps add or remove items instead of replacing the selection.
  const touch = useRef({ lastPress: -Infinity, selecting: false });
  const { marquee, begin: beginMarquee } = useMarquee(
    scrollRef,
    rect => {
      const hits = entriesInRect(layout, entries.length, rect).map(index => entries[index]!.path);
      controller.selectPaths(new Set([...marqueeBase.current, ...hits]));
    },
    () => controller.selectPaths(marqueeBase.current),
  );

  function entryAt(target: EventTarget): Entry | null {
    const item = target instanceof Element ? target.closest<HTMLElement>("[data-entry-index]") : null;
    return item ? entries[Number(item.dataset.entryIndex)] ?? null : null;
  }

  function currentSelection(): Entry[] {
    const current = getFrameState(object.id, object.path);
    return current.selectionPath === object.path ? entries.filter(entry => current.selected.has(entry.path)) : [];
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    clearTimeout(renameTimer.current);
    const element = scrollRef.current!;
    // Leave the scrollbar alone.
    if (event.target === element && event.nativeEvent.offsetX > element.clientWidth) return;
    event.preventDefault();
    element.focus({ preventScroll: true });

    const entry = entryAt(event.target);
    if (event.pointerType === "touch") {
      touch.current.lastPress = performance.now();
      if (selected.size === 0) touch.current.selecting = false;
    }
    const mode = event.pointerType === "touch" && touch.current.selecting ? "toggle" : clickModeFor(event);
    if (!entry) {
      marqueeBase.current = mode === "replace" ? new Set() : new Set(selected);
      if (mode === "replace") controller.clearSelection();
      beginMarquee(event);
      return;
    }

    const wasSelected = selected.has(entry.path);
    const onlySelected = wasSelected && selected.size === 1;
    const onName = event.target instanceof Element && event.target.closest("[data-name]") !== null;
    // Pressing an already selected item keeps the selection so it can be
    // dragged; a plain click without dragging then narrows it to that item.
    if (!(mode === "replace" && wasSelected)) controller.click(entry.path, mode);
    if (mode === "toggle" && wasSelected) return;
    workspace.beginFileDrag(
      event,
      () => {
        const dragged = currentSelection();
        return dragged.length > 0 ? { sourceId: object.sourceId, fromPath: object.path, entries: dragged } : null;
      },
      mode === "replace" && wasSelected
        ? () => {
          controller.click(entry.path, "replace");
          if (onlySelected && onName && event.pointerType !== "touch") {
            renameTimer.current = setTimeout(() => startRename(entry), RENAME_CLICK_MS);
          }
        }
        : undefined,
    );
  }

  function handleDoubleClick(event: MouseEvent) {
    clearTimeout(renameTimer.current);
    const entry = entryAt(event.target);
    if (entry) controller.open(entry, { newFrame: event.metaKey || event.ctrlKey });
  }

  // A middle-click opens a folder in a new frame, as a middle-click opens a link in a new tab.
  function handleAuxClick(event: MouseEvent) {
    const entry = entryAt(event.target);
    if (event.button !== 1 || entry?.kind !== "directory") return;
    event.preventDefault();
    controller.open(entry, { newFrame: true });
  }

  function openEntryMenu(at: { x: number; y: number } | Element, entry: Entry | null) {
    if (!entry) {
      contextMenu.open(at, folderMenu(controller, workspace, onChange, edits), sourceName);
      return;
    }
    let targets = currentSelection();
    if (!targets.some(item => item.path === entry.path)) {
      controller.click(entry.path, "replace");
      targets = [entry];
    }
    contextMenu.open(at, entryMenu(controller, workspace, targets, edits), targets.length === 1 ? entry.name : `${targets.length} items`);
  }

  function handleContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    clearTimeout(renameTimer.current);
    if (performance.now() - touch.current.lastPress < TOUCH_MENU_MS) touch.current.selecting = true;
    openEntryMenu({ x: event.clientX, y: event.clientY }, entryAt(event.target));
  }

  function runTypeahead(key: string) {
    const buffer = typeahead.current;
    clearTimeout(buffer.timer);
    buffer.query += key;
    buffer.timer = setTimeout(() => { buffer.query = ""; }, TYPEAHEAD_RESET_MS);
    const index = findTypeahead(entries, buffer.query, state.focus);
    if (index >= 0) controller.click(entries[index]!.path, "replace");
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    clearTimeout(renameTimer.current);
    const command = event.metaKey || event.ctrlKey;
    const columns = object.view === "grid" ? layout.columns : 1;
    const page = Math.max(1, Math.floor((scrollRef.current?.clientHeight ?? 0) / layout.rowHeight) - 1) * columns;

    if (isContextMenuKey(event)) {
      const focused = focusIndex >= 0 ? document.getElementById(`${idPrefix}-${focusIndex}`) : null;
      openEntryMenu(focused ?? event.currentTarget, focusIndex >= 0 ? entries[focusIndex]! : null);
    } else if (event.key === "ArrowDown" && command) controller.openSelection();
    else if (event.key === "ArrowUp" && command) controller.up();
    else if (event.key === "ArrowDown") controller.step(columns, event.shiftKey);
    else if (event.key === "ArrowUp") controller.step(-columns, event.shiftKey);
    else if (event.key === "ArrowRight" && event.altKey) controller.forward();
    else if (event.key === "ArrowLeft" && event.altKey) controller.back();
    else if (event.key === "ArrowRight" && columns > 1) controller.step(1, event.shiftKey);
    else if (event.key === "ArrowLeft" && columns > 1) controller.step(-1, event.shiftKey);
    else if (event.key === "PageDown") controller.step(page, event.shiftKey);
    else if (event.key === "PageUp") controller.step(-page, event.shiftKey);
    else if (event.key === "Home") controller.step(-entries.length, event.shiftKey);
    else if (event.key === "End") controller.step(entries.length, event.shiftKey);
    else if (event.key === "Enter") controller.openSelection({ newFrame: command });
    // ⌘1 and ⌘2 belong to the browser's tabs, so the view keys add ⌥.
    else if (command && event.altKey && event.code === "Digit1") onChange({ view: "list" });
    else if (command && event.altKey && event.code === "Digit2") onChange({ view: "grid" });
    else if (event.key === "F2") {
      const chosen = currentSelection();
      if (chosen.length === 1) startRename(chosen[0]!);
    } else if ((event.key === "Backspace" && command) || event.key === "Delete") trashItems(currentSelection());
    // ⇧⌘N is the browser's private window, so a new folder takes ⌥⌘N.
    else if (command && event.altKey && event.code === "KeyN") void newFolder();
    else if (event.key === "c" && command) copyItems(currentSelection());
    else if (event.key === "d" && command) duplicateItems(currentSelection());
    // ⌥ changes the key's character, so match its position.
    else if (event.code === "KeyV" && command && !event.shiftKey) paste(event.altKey ? "move" : "copy");
    else if (event.key === "Backspace" && !command) controller.up();
    else if (event.key === "[" && command) controller.back();
    else if (event.key === "]" && command) controller.forward();
    else if (event.key === " " && typeahead.current.query === "") controller.quickLook();
    else if (event.key === "a" && command) controller.selectPaths(entries.map(entry => entry.path), state.focus);
    else if (event.key.toLowerCase() === "g" && command && event.shiftKey) onEditPath(true);
    else if (event.key === "i" && command) {
      const chosen = currentSelection();
      workspace.getInfo(object.sourceId, chosen.length > 0 ? chosen.map(entry => entry.path) : [object.path]);
    }
    else if ((event.key === "f" && command) || event.key === "/") filterRef.current?.focus();
    else if (event.key === "Escape" && (selected.size > 0 || state.filter)) {
      if (state.filter) controller.setFilter("");
      else controller.clearSelection();
    } else if (event.key.length === 1 && !command && !event.altKey && !isBoardShortcut(event)) runTypeahead(event.key);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  return {
    marquee, handlePointerDown, handleDoubleClick, handleAuxClick, handleContextMenu, handleKeyDown,
    cancelRenameClick: () => clearTimeout(renameTimer.current),
  };
}
