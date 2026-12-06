import { createContext, useContext, type PointerEvent } from "react";
import type { Alignment, ResizeEdge } from "./geometry";
import type { Camera, Point } from "./model";

export type Arrangement = Alignment | "distribute-x" | "distribute-y" | "tidy";

/** What objects on the board can ask the board to do. */
export interface BoardInteraction {
  camera: () => Camera;
  screenToWorld: (point: Point) => Point;
  selection: () => ReadonlySet<string>;
  select: (id: string, mode: "replace" | "toggle" | "keep") => void;
  beginMove: (id: string, event: PointerEvent) => void;
  beginResize: (id: string, edge: ResizeEdge, event: PointerEvent) => void;
  /** Moves the object (and the rest of the selection, if it is selected) by world units. */
  nudge: (id: string, dx: number, dy: number) => void;
  /** Fills the view with the object, or goes back to where you were if it already does. */
  toggleFocus: (id: string) => void;
  remove: (ids: readonly string[]) => void;
  arrange: (ids: readonly string[], arrangement: Arrangement) => void;
  /** Puts a new group around the objects and starts naming it. */
  group: (ids: readonly string[]) => void;
}

export const BoardInteractionContext = createContext<BoardInteraction | null>(null);

/** The object focus mode is showing, if any. */
export const FocusedObjectContext = createContext<string | null>(null);

export function useBoardInteraction(): BoardInteraction {
  const value = useContext(BoardInteractionContext);
  if (!value) throw new Error("Board objects must render inside <Board>");
  return value;
}

export function useFocusedObject(): string | null {
  return useContext(FocusedObjectContext);
}
