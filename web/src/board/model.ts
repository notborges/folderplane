import type { SortState } from "../files/sort";

// The board document is an arrangement of references. It never contains file
// data, and changing it never touches disk.

export const BOARD_SCHEMA = 1;

/** The world point shown at the viewport's top-left corner, and the scale. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type ViewMode = "list" | "grid";

/** The list columns beside the name, which always shows and takes the remaining width. */
export type ListColumn = "modified" | "size" | "kind";

export interface ListColumns {
  /** Always in LIST_COLUMNS order. */
  shown: ListColumn[];
  widths: Record<ListColumn, number>;
}

export const LIST_COLUMNS: readonly ListColumn[] = ["modified", "size", "kind"];
export const DEFAULT_LIST_COLUMNS: ListColumns = { shown: ["modified", "size", "kind"], widths: { modified: 132, size: 76, kind: 116 } };
export const COLUMN_WIDTH = { min: 56, max: 360 };

/** Thumbnail height in thumbnail view, set per frame. */
export const THUMB_SIZE = { min: 64, default: 98, max: 220 };

interface ObjectBase extends Rect {
  id: string;
}

export interface FolderObject extends ObjectBase {
  kind: "folder";
  sourceId: string;
  path: string;
  view: ViewMode;
  sort: SortState;
  showHidden: boolean;
  columns: ListColumns;
  thumbSize: number;
}

export interface FileObject extends ObjectBase {
  kind: "file";
  sourceId: string;
  path: string;
}

export interface NoteObject extends ObjectBase {
  kind: "note";
  text: string;
}

/** A labelled region drawn behind other objects; whatever sits inside it moves with it. */
export interface GroupObject extends ObjectBase {
  kind: "group";
  name: string;
}

/** A source's Trash, listing what was deleted there, to put back or delete for good. */
export interface TrashObject extends ObjectBase {
  kind: "trash";
  sourceId: string;
}

export type BoardObject = FolderObject | FileObject | NoteObject | GroupObject | TrashObject;

export interface BoardDocument {
  schema: typeof BOARD_SCHEMA;
  camera: Camera;
  /** Back to front: the last object is drawn on top. */
  objects: BoardObject[];
}

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 4;
export const MAX_OBJECTS = 400;

/** How much detail objects show at a given zoom (semantic zoom). */
export type DetailLevel = "full" | "overview" | "map";

export function detailLevel(zoom: number): DetailLevel {
  if (zoom >= 0.6) return "full";
  if (zoom >= 0.28) return "overview";
  return "map";
}

export const MIN_SIZE: Record<BoardObject["kind"], { width: number; height: number }> = {
  folder: { width: 360, height: 240 },
  file: { width: 220, height: 120 },
  note: { width: 160, height: 80 },
  group: { width: 200, height: 120 },
  trash: { width: 360, height: 240 },
};

export const GROUP_NAME_MAX = 120;
