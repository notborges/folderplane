import { useLayoutEffect, useRef, type RefObject } from "react";
import type { BoardObject, Camera } from "./model";

/** Screen space covered by floating UI, kept clear when fitting or revealing objects. */
export interface SafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * The board's latest state, for event handlers and animations that outlive a
 * render. Reading these instead of props keeps the handlers stable.
 */
export interface BoardRefs {
  viewport: RefObject<HTMLDivElement | null>;
  camera: RefObject<Camera>;
  objects: RefObject<readonly BoardObject[]>;
  selection: RefObject<ReadonlySet<string>>;
  safeArea: RefObject<SafeArea>;
}

/**
 * `objects` starts empty: the board keeps it current with the objects as
 * shown, which focus mode may resize, once those are known.
 */
export function useBoardRefs(camera: Camera, selection: ReadonlySet<string>, safeArea: SafeArea): BoardRefs {
  const refs: BoardRefs = {
    viewport: useRef<HTMLDivElement>(null),
    camera: useRef(camera),
    objects: useRef<readonly BoardObject[]>([]),
    selection: useRef(selection),
    safeArea: useRef(safeArea),
  };
  useLayoutEffect(() => {
    refs.camera.current = camera;
    refs.selection.current = selection;
    refs.safeArea.current = safeArea;
  });
  return refs;
}
