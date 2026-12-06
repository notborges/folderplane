import { useCallback, useSyncExternalStore } from "react";

/**
 * Per-frame interaction state: history, selection, filter, scroll. It lives
 * outside components, keyed by board object id, so a frame that is culled
 * offscreen and remounted comes back exactly as it was. It is not persisted.
 */
export interface FrameState {
  back: string[];
  forward: string[];
  /** Selected entry paths, scoped to `selectionPath`. */
  selected: ReadonlySet<string>;
  /** Range-selection anchor and keyboard focus (entry paths). */
  anchor: string | null;
  focus: string | null;
  selectionPath: string;
  filter: string;
  scrollTop: number;
}

const HISTORY_LIMIT = 50;
const states = new Map<string, FrameState>();
const listeners = new Map<string, Set<() => void>>();

function initial(path: string): FrameState {
  return { back: [], forward: [], selected: new Set(), anchor: null, focus: null, selectionPath: path, filter: "", scrollTop: 0 };
}

export function getFrameState(id: string, path: string): FrameState {
  let state = states.get(id);
  if (!state) {
    state = initial(path);
    states.set(id, state);
  }
  return state;
}

export function updateFrameState(id: string, path: string, change: (state: FrameState) => FrameState): void {
  const next = change(getFrameState(id, path));
  states.set(id, next);
  listeners.get(id)?.forEach(listener => listener());
}

/** Records a navigation from `from` to `to` and resets folder-scoped state. */
export function pushHistory(state: FrameState, from: string, to: string, select: string | null = null): FrameState {
  return {
    ...state,
    back: [...state.back, from].slice(-HISTORY_LIMIT),
    forward: [],
    ...folderReset(to, select),
  };
}

export function folderReset(path: string, select: string | null = null): Pick<FrameState, "selected" | "anchor" | "focus" | "selectionPath" | "filter" | "scrollTop"> {
  return {
    selected: select ? new Set([select]) : new Set(),
    anchor: select,
    focus: select,
    selectionPath: path,
    filter: "",
    scrollTop: 0,
  };
}

export function discardFrameState(id: string): void {
  states.delete(id);
  listeners.delete(id);
}

export function useFrameState(id: string, path: string): [FrameState, (change: (state: FrameState) => FrameState) => void] {
  const subscribe = useCallback((listener: () => void) => {
    let set = listeners.get(id);
    if (!set) {
      set = new Set();
      listeners.set(id, set);
    }
    set.add(listener);
    return () => set.delete(listener);
  }, [id]);
  const state = useSyncExternalStore(subscribe, () => getFrameState(id, path));
  const update = useCallback((change: (state: FrameState) => FrameState) => updateFrameState(id, path, change), [id, path]);
  return [state, update];
}
