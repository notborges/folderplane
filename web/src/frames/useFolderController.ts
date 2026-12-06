import { useCallback, useMemo } from "react";
import type { FolderObject } from "../board/model";
import { parentPath, ROOT_PATH } from "../files/paths";
import { filterEntries, sortEntries, type SortState } from "../files/sort";
import type { Entry } from "../files/types";
import { useListing } from "../files/useListing";
import type { Listing } from "../files/listingStore";
import { useWorkspace } from "../workspace/WorkspaceContext";
import { folderReset, pushHistory, useFrameState, type FrameState } from "./frameState";
import { selectByClick, selectByStep, type ClickMode } from "./selection";

export interface FolderController {
  object: FolderObject;
  listing: Listing;
  /** Sorted, filtered, hidden-aware entries in display order. */
  entries: readonly Entry[];
  totalCount: number;
  state: FrameState;
  selectedEntries: Entry[];
  navigate: (path: string, select?: string | null) => void;
  back: () => void;
  forward: () => void;
  up: () => void;
  open: (entry: Entry, options?: { newFrame?: boolean }) => void;
  openSelection: (options?: { newFrame?: boolean }) => void;
  quickLook: (entry?: Entry) => void;
  click: (path: string, mode: ClickMode) => void;
  step: (delta: number, extend: boolean) => void;
  selectPaths: (paths: Iterable<string>, focus?: string | null) => void;
  clearSelection: () => void;
  setFilter: (filter: string) => void;
  setScrollTop: (scrollTop: number) => void;
  refresh: () => void;
}

/** Hidden files follow the Unix dotfile convention. */
function isHidden(entry: Entry): boolean {
  return entry.name.startsWith(".");
}

export function useFolderController(object: FolderObject, onChange: (patch: Partial<FolderObject>) => void): FolderController {
  const workspace = useWorkspace();
  const { listing, refresh } = useListing(object.sourceId, object.path);
  const [state, update] = useFrameState(object.id, object.path);

  const visible = useMemo(() => {
    const shown = object.showHidden ? listing.entries : listing.entries.filter(entry => !isHidden(entry));
    return sortEntries(filterEntries(shown, state.filter), object.sort);
  }, [listing.entries, object.showHidden, object.sort, state.filter]);

  // Selection belongs to the folder it was made in.
  const selected = state.selectionPath === object.path ? state.selected : new Set<string>();
  const selectedEntries = useMemo(() => visible.filter(entry => selected.has(entry.path)), [visible, selected]);

  const navigate = useCallback((path: string, select: string | null = null) => {
    if (path === object.path) return;
    update(current => pushHistory(current, object.path, path, select));
    onChange({ path });
  }, [object.path, onChange, update]);

  const back = useCallback(() => {
    const target = state.back.at(-1);
    if (target === undefined) return;
    update(current => ({ ...current, back: current.back.slice(0, -1), forward: [object.path, ...current.forward], ...folderReset(target) }));
    onChange({ path: target });
  }, [object.path, onChange, state.back, update]);

  const forward = useCallback(() => {
    const target = state.forward[0];
    if (target === undefined) return;
    update(current => ({ ...current, back: [...current.back, object.path], forward: current.forward.slice(1), ...folderReset(target) }));
    onChange({ path: target });
  }, [object.path, onChange, state.forward, update]);

  // Going up selects the folder you came from, so you keep your place.
  const up = useCallback(() => {
    if (object.path !== ROOT_PATH) navigate(parentPath(object.path), object.path);
  }, [navigate, object.path]);

  const open = useCallback((entry: Entry, options: { newFrame?: boolean } = {}) => {
    if (entry.kind === "directory") {
      if (options.newFrame) workspace.openFolder(object.sourceId, entry.path, object.id);
      else navigate(entry.path);
    } else {
      workspace.openFile(object.sourceId, entry, object.id);
    }
  }, [navigate, object.id, object.sourceId, workspace]);

  const openSelection = useCallback((options: { newFrame?: boolean } = {}) => {
    const [first, ...rest] = selectedEntries;
    if (!first) return;
    // Several folders open as several frames; navigating in place only makes sense for one.
    if (rest.length > 0) selectedEntries.forEach(entry => open(entry, { newFrame: true }));
    else open(first, options);
  }, [open, selectedEntries]);

  const quickLook = useCallback((entry?: Entry) => {
    const files = visible.filter(item => item.kind !== "directory");
    const target = entry ?? selectedEntries.find(item => item.kind !== "directory");
    if (!target) return;
    workspace.quickLook(object.sourceId, files, Math.max(0, files.findIndex(item => item.path === target.path)));
  }, [object.sourceId, selectedEntries, visible, workspace]);

  const setSelection = useCallback((change: (current: FrameState) => Partial<FrameState>) => {
    update(current => ({ ...current, ...change(current), selectionPath: object.path }));
  }, [object.path, update]);

  const scoped = useCallback((current: FrameState) => (current.selectionPath === object.path
    ? { selected: current.selected, anchor: current.anchor, focus: current.focus }
    : { selected: new Set<string>(), anchor: null, focus: null }), [object.path]);

  return {
    object,
    listing,
    entries: visible,
    totalCount: listing.entries.length,
    state,
    selectedEntries,
    navigate,
    back,
    forward,
    up,
    open,
    openSelection,
    quickLook,
    click: (path, mode) => setSelection(current => selectByClick(scoped(current), visible, path, mode)),
    step: (delta, extend) => setSelection(current => selectByStep(scoped(current), visible, delta, extend)),
    selectPaths: (paths, focus = null) => setSelection(() => {
      const selection = new Set(paths);
      return { selected: selection, anchor: focus, focus };
    }),
    clearSelection: () => setSelection(() => ({ selected: new Set(), anchor: null, focus: null })),
    setFilter: filter => update(current => ({ ...current, filter })),
    setScrollTop: scrollTop => update(current => (current.scrollTop === scrollTop ? current : { ...current, scrollTop })),
    refresh,
  };
}

export function sortLabel(sort: SortState): string {
  const names = { name: "Name", modified: "Date modified", size: "Size", kind: "Kind" } as const;
  return names[sort.key];
}
