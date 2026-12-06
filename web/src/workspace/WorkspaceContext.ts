import { createContext, useContext, type PointerEvent } from "react";
import type { Source } from "../api/sources";
import type { Entry } from "../files/types";
import type { FileOperations } from "../operations/types";

/** A set of files picked up for dragging, always from a single source. */
export interface FileDragPayload {
  sourceId: string;
  /** The folder the files came from, so dropping back onto it is a no-op. */
  fromPath: string;
  entries: Entry[];
}

/** A button on a notice, such as Undo. */
export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface NoticeOptions {
  action?: NoticeAction | undefined;
  /** More than one action, such as Show and Undo after a copy. */
  actions?: readonly NoticeAction[] | undefined;
  /** "warning" marks something that didn't happen as asked. */
  tone?: "warning" | undefined;
}

/**
 * The actions frames and viewers may ask of the workspace. The app shell
 * provides the implementation; components never reach into board state.
 */
export interface Workspace {
  source: (sourceId: string) => Source | undefined;
  sourceName: (sourceId: string) => string;
  /** Opens a folder as a new frame next to `nearObjectId`. */
  openFolder: (sourceId: string, path: string, nearObjectId?: string) => void;
  /** Opens a file as a viewer on the board next to `nearObjectId`. */
  openFile: (sourceId: string, entry: Entry, nearObjectId?: string) => void;
  quickLook: (sourceId: string, entries: readonly Entry[], index: number) => void;
  /** Get Info for items in one folder, or for a source's root ("."). */
  getInfo: (sourceId: string, paths: readonly string[]) => void;
  /** Asks where a missing folder or file on the board is now, and points the object there. */
  locate: (objectId: string) => void;
  /**
   * Starts tracking a possible file drag from a pointerdown. `payload` is read
   * once the pointer passes the drag threshold; `onTap` runs instead when it
   * never does, so a plain click can still adjust the selection.
   */
  beginFileDrag: (event: PointerEvent, payload: () => FileDragPayload | null, onTap?: () => void) => void;
  /** Shows a brief notice; the returned function takes it down early. */
  notify: (message: string, options?: NoticeOptions) => () => void;
  /** Renaming, moving, trashing and new folders, with undo. */
  files: FileOperations;
}

export const WorkspaceContext = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const workspace = useContext(WorkspaceContext);
  if (!workspace) throw new Error("useWorkspace must be used inside the workspace provider");
  return workspace;
}
