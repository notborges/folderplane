import { isFiniteNumberBetween, isRecord } from "../lib/guards";
import { isValidPath } from "../files/paths";
import { DEFAULT_SORT, SORT_KEYS, type SortState } from "../files/sort";
import { clampZoom } from "./camera";
import {
  BOARD_SCHEMA, COLUMN_WIDTH, DEFAULT_LIST_COLUMNS, GROUP_NAME_MAX, LIST_COLUMNS, MAX_OBJECTS, THUMB_SIZE,
  type BoardDocument, type BoardObject, type Camera, type ListColumns,
} from "./model";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const SOURCE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const COORDINATE = 1_000_000;

export function emptyDocument(): BoardDocument {
  return { schema: BOARD_SCHEMA, camera: { x: -80, y: -80, zoom: 1 }, objects: [] };
}

/**
 * Board documents come back from the server and may have been written by an
 * older client or edited by hand. Invalid objects are dropped individually so
 * one bad entry never loses the whole board.
 */
export function parseDocument(value: unknown): BoardDocument {
  if (!isRecord(value) || value.schema !== BOARD_SCHEMA) return emptyDocument();
  const objects: BoardObject[] = [];
  const seen = new Set<string>();
  if (Array.isArray(value.objects)) {
    for (const item of value.objects.slice(0, MAX_OBJECTS)) {
      const object = parseObject(item);
      if (object && !seen.has(object.id)) {
        seen.add(object.id);
        objects.push(object);
      }
    }
  }
  return { schema: BOARD_SCHEMA, camera: parseCamera(value.camera), objects };
}

function parseCamera(value: unknown): Camera {
  if (!isRecord(value)) return emptyDocument().camera;
  const { x, y, zoom } = value;
  if (!isFiniteNumberBetween(x, -COORDINATE, COORDINATE) || !isFiniteNumberBetween(y, -COORDINATE, COORDINATE)
    || typeof zoom !== "number" || !Number.isFinite(zoom)) {
    return emptyDocument().camera;
  }
  return { x, y, zoom: clampZoom(zoom) };
}

function parseSort(value: unknown): SortState {
  if (!isRecord(value)) return DEFAULT_SORT;
  const key = SORT_KEYS.find(candidate => candidate === value.key);
  const direction = value.direction === "desc" ? "desc" : "asc";
  return key ? { key, direction } : DEFAULT_SORT;
}

function parseColumns(value: unknown): ListColumns {
  if (!isRecord(value) || !Array.isArray(value.shown) || !isRecord(value.widths)) return DEFAULT_LIST_COLUMNS;
  const listed: unknown[] = value.shown;
  const shown = LIST_COLUMNS.filter(column => listed.includes(column));
  const widths = { ...DEFAULT_LIST_COLUMNS.widths };
  for (const column of LIST_COLUMNS) {
    const width = value.widths[column];
    if (isFiniteNumberBetween(width, COLUMN_WIDTH.min, COLUMN_WIDTH.max)) widths[column] = Math.round(width);
  }
  return { shown, widths };
}

function parseObject(value: unknown): BoardObject | null {
  if (!isRecord(value) || typeof value.id !== "string" || !ID.test(value.id)) return null;
  const { x, y, width, height } = value;
  if (!isFiniteNumberBetween(x, -COORDINATE, COORDINATE) || !isFiniteNumberBetween(y, -COORDINATE, COORDINATE)
    || !isFiniteNumberBetween(width, 40, 8000) || !isFiniteNumberBetween(height, 40, 8000)) {
    return null;
  }
  const rect = { id: value.id, x, y, width, height };

  switch (value.kind) {
    case "folder": {
      const location = sourceLocation(value.sourceId, value.path);
      if (!location) return null;
      return {
        ...rect,
        kind: "folder",
        ...location,
        view: value.view === "grid" ? "grid" : "list",
        sort: parseSort(value.sort),
        showHidden: value.showHidden === true,
        columns: parseColumns(value.columns),
        thumbSize: isFiniteNumberBetween(value.thumbSize, THUMB_SIZE.min, THUMB_SIZE.max) ? Math.round(value.thumbSize) : THUMB_SIZE.default,
      };
    }
    case "file": {
      const location = sourceLocation(value.sourceId, value.path);
      if (!location || location.path === ".") return null;
      return { ...rect, kind: "file", ...location };
    }
    case "note":
      if (typeof value.text !== "string") return null;
      return { ...rect, kind: "note", text: value.text.slice(0, 20_000) };
    case "trash": {
      const location = sourceLocation(value.sourceId, ".");
      return location ? { ...rect, kind: "trash", sourceId: location.sourceId } : null;
    }
    case "group":
      if (typeof value.name !== "string") return null;
      return { ...rect, kind: "group", name: value.name.slice(0, GROUP_NAME_MAX) };
    default:
      return null;
  }
}

function sourceLocation(sourceId: unknown, path: unknown): { sourceId: string; path: string } | null {
  if (typeof sourceId !== "string" || !SOURCE_ID.test(sourceId) || typeof path !== "string" || !isValidPath(path)) return null;
  return { sourceId, path };
}
