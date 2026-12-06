import { useCallback, useLayoutEffect, useRef, type Dispatch, type RefObject } from "react";
import type { Source } from "../api/sources";
import type { BoardHandle } from "../board/Board";
import { markFresh } from "../board/fresh";
import { MAX_OBJECTS, type BoardObject, type Point } from "../board/model";
import type { BoardAction } from "../board/reducer";
import { ROOT_PATH } from "../files/paths";
import type { Entry } from "../files/types";
import type { FileDragPayload } from "../workspace/WorkspaceContext";
import { centeredAt, fileObject, FOLDER_SIZE, folderObject, NOTE_SIZE, noteObject, placeObject, sizeFor, TRASH_SIZE, trashObject } from "./objects";

/** Items dropped at once beyond this are left off the board. */
const DROP_LIMIT = 24;
/** Several dropped items fan out from the pointer by this much each. */
const DROP_CASCADE = 28;

interface BoardActionsOptions {
  objects: readonly BoardObject[];
  dispatch: Dispatch<BoardAction>;
  boardRef: RefObject<BoardHandle | null>;
  onSelect: (selection: ReadonlySet<string>) => void;
  notify: (message: string) => void;
}

/**
 * Putting things on the board: opening folders, files and sources as frames
 * (or revealing the frame already showing them), notes, and drops. New
 * objects are selected and scrolled into view.
 */
export function useBoardActions({ objects, dispatch, boardRef, onSelect, notify }: BoardActionsOptions) {
  // The actions read the latest board through a ref so their identity stays
  // stable and frames don't re-render on every camera move.
  const objectsRef = useRef(objects);
  useLayoutEffect(() => {
    objectsRef.current = objects;
  });

  const viewCenter = useCallback((): Point => boardRef.current?.center() ?? { x: 0, y: 0 }, [boardRef]);

  const addObjects = useCallback((added: BoardObject[]) => {
    const room = MAX_OBJECTS - objectsRef.current.length;
    if (room <= 0) {
      notify(`A board holds up to ${MAX_OBJECTS} objects. Close some to make room.`);
      return;
    }
    const kept = added.slice(0, room);
    dispatch({ type: "add", objects: kept });
    onSelect(new Set(kept.map(object => object.id)));
    const first = kept[0];
    // Reveal after the board has rendered the new object.
    if (first) requestAnimationFrame(() => boardRef.current?.reveal(first.id));
  }, [boardRef, dispatch, notify, onSelect]);

  const revealObject = useCallback((id: string) => {
    onSelect(new Set([id]));
    dispatch({ type: "raise", ids: [id] });
    boardRef.current?.reveal(id);
  }, [boardRef, dispatch, onSelect]);

  const openFolder = useCallback((sourceId: string, path: string, nearObjectId?: string) => {
    addObjects([folderObject(sourceId, path, placeObject(objectsRef.current, nearObjectId, FOLDER_SIZE, viewCenter()))]);
  }, [addObjects, viewCenter]);

  const openFile = useCallback((sourceId: string, entry: Entry, nearObjectId?: string) => {
    const existing = objectsRef.current.find(object => object.kind === "file" && object.sourceId === sourceId && object.path === entry.path);
    if (existing) {
      revealObject(existing.id);
      return;
    }
    addObjects([fileObject(sourceId, entry.path, placeObject(objectsRef.current, nearObjectId, sizeFor(entry), viewCenter()))]);
  }, [addObjects, revealObject, viewCenter]);

  const openSource = useCallback((source: Source, forceNew = false) => {
    const existing = objectsRef.current.find(object => object.kind === "folder" && object.sourceId === source.id && object.path === ROOT_PATH);
    if (existing && !forceNew) revealObject(existing.id);
    else openFolder(source.id, ROOT_PATH);
  }, [openFolder, revealObject]);

  const openTrash = useCallback((sourceId: string) => {
    const existing = objectsRef.current.find(object => object.kind === "trash" && object.sourceId === sourceId);
    if (existing) revealObject(existing.id);
    else addObjects([trashObject(sourceId, placeObject(objectsRef.current, undefined, TRASH_SIZE, viewCenter()))]);
  }, [addObjects, revealObject, viewCenter]);

  const addNote = useCallback((at?: Point) => {
    const note = noteObject(centeredAt(at ?? viewCenter(), NOTE_SIZE));
    markFresh(note.id);
    addObjects([note]);
  }, [addObjects, viewCenter]);

  const dropOnBoard = useCallback((payload: FileDragPayload, clientX: number, clientY: number) => {
    const board = boardRef.current;
    if (!board) return;
    const origin = board.clientToWorld(clientX, clientY);
    const entries = payload.entries.slice(0, DROP_LIMIT);
    if (payload.entries.length > DROP_LIMIT) notify(`Pinned the first ${DROP_LIMIT} of ${payload.entries.length} items.`);
    addObjects(entries.map((entry, index) => {
      const rect = { x: Math.round(origin.x + index * DROP_CASCADE), y: Math.round(origin.y + index * DROP_CASCADE), ...sizeFor(entry) };
      return entry.kind === "directory" ? folderObject(payload.sourceId, entry.path, rect) : fileObject(payload.sourceId, entry.path, rect);
    }));
  }, [addObjects, boardRef, notify]);

  return { addObjects, revealObject, openFolder, openFile, openSource, openTrash, addNote, dropOnBoard };
}
