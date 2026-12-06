import type { Source } from "../api/sources";
import { emptyDocument } from "../board/document";
import { placeNear } from "../board/geometry";
import { DEFAULT_LIST_COLUMNS, THUMB_SIZE, type BoardDocument, type BoardObject, type FileObject, type FolderObject, type NoteObject, type Point, type Rect, type TrashObject } from "../board/model";
import { ROOT_PATH } from "../files/paths";
import { DEFAULT_SORT } from "../files/sort";
import type { Entry } from "../files/types";
import { createId } from "../lib/id";
import { viewerKind, viewerSize } from "../viewers/viewerKind";

// Factories for new board objects and where to put them.

export const FOLDER_SIZE = { width: 640, height: 460 };
export const NOTE_SIZE = { width: 260, height: 180 };
export const TRASH_SIZE = { width: 600, height: 400 };

export function folderObject(sourceId: string, path: string, rect: Rect): FolderObject {
  return {
    id: createId("folder"), kind: "folder", sourceId, path, view: "list", sort: DEFAULT_SORT, showHidden: false,
    columns: DEFAULT_LIST_COLUMNS, thumbSize: THUMB_SIZE.default, ...rect,
  };
}

export function fileObject(sourceId: string, path: string, rect: Rect): FileObject {
  return { id: createId("file"), kind: "file", sourceId, path, ...rect };
}

export function trashObject(sourceId: string, rect: Rect): TrashObject {
  return { id: createId("trash"), kind: "trash", sourceId, ...rect };
}

export function noteObject(rect: Rect): NoteObject {
  return { id: createId("note"), kind: "note", text: "", ...rect };
}

export function sizeFor(entry: Entry): { width: number; height: number } {
  return entry.kind === "directory" ? FOLDER_SIZE : viewerSize(viewerKind(entry));
}

/** A rectangle of `size` centred on `point`. */
export function centeredAt(point: Point, size: { width: number; height: number }): Rect {
  return { x: Math.round(point.x - size.width / 2), y: Math.round(point.y - size.height / 2), ...size };
}

/** Next to `anchor` if given, else in a free spot near the centre of the view. */
export function placeObject(objects: readonly BoardObject[], anchorId: string | undefined, size: { width: number; height: number }, viewCenter: Point): Rect {
  const anchor = anchorId ? objects.find(object => object.id === anchorId) ?? null : null;
  if (anchor) return placeNear(anchor, size, objects);
  const centered = centeredAt(viewCenter, size);
  const overlaps = objects.some(object => centered.x < object.x + object.width && centered.x + centered.width > object.x
    && centered.y < object.y + object.height && centered.y + centered.height > object.y);
  return overlaps ? placeNear({ ...centered, width: 0, x: centered.x - 32 }, size, objects) : centered;
}

const STARTER_COLUMNS = 3;
const STARTER_GAP = 48;

/**
 * The first board: one frame per source that isn't turned off, in rows of
 * three. Offline sources get a frame too; it fills in once they're mounted.
 * `leftInset` is screen space covered by the places panel, kept clear of frames.
 */
export function starterBoard(sources: readonly Source[], leftInset = 0): BoardDocument {
  const document = emptyDocument();
  const shown = sources.filter(source => source.status !== "disabled");
  document.objects = shown.map((source, index) => folderObject(source.id, ROOT_PATH, {
    x: (index % STARTER_COLUMNS) * (FOLDER_SIZE.width + STARTER_GAP),
    y: Math.floor(index / STARTER_COLUMNS) * (FOLDER_SIZE.height + STARTER_GAP),
    ...FOLDER_SIZE,
  }));
  document.camera = { x: -(leftInset + 40), y: -96, zoom: 1 };
  return document;
}
