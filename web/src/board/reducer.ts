import { MAX_OBJECTS, MIN_SIZE, type BoardDocument, type BoardObject, type Camera, type Rect } from "./model";

/** A partial update to one kind of object; `id` and `kind` never change. */
export type ObjectPatch = {
  [Kind in BoardObject["kind"]]: Partial<Omit<Extract<BoardObject, { kind: Kind }>, "id" | "kind">>
}[BoardObject["kind"]];

export type BoardAction =
  | { type: "add"; objects: BoardObject[] }
  | { type: "update"; id: string; patch: ObjectPatch }
  | { type: "setRects"; rects: ReadonlyArray<{ id: string } & Partial<Rect>> }
  | { type: "remove"; ids: readonly string[] }
  | { type: "raise"; ids: readonly string[] }
  | { type: "camera"; camera: Camera }
  | { type: "replace"; document: BoardDocument };

// Unchanged objects keep their identity so memoized objects skip rendering
// while something else on the board moves.
export function boardReducer(state: BoardDocument, action: BoardAction): BoardDocument {
  switch (action.type) {
    case "add": {
      const room = MAX_OBJECTS - state.objects.length;
      if (room <= 0) return state;
      return { ...state, objects: [...state.objects, ...action.objects.slice(0, room)] };
    }
    case "update":
      return mapObjects(state, object => object.id === action.id ? { ...object, ...action.patch } as BoardObject : object);
    case "setRects": {
      const rects = new Map(action.rects.map(rect => [rect.id, rect]));
      return mapObjects(state, object => {
        const rect = rects.get(object.id);
        return rect ? withRect(object, rect) : object;
      });
    }
    case "remove": {
      const ids = new Set(action.ids);
      const objects = state.objects.filter(object => !ids.has(object.id));
      return objects.length === state.objects.length ? state : { ...state, objects };
    }
    case "raise": {
      const ids = new Set(action.ids);
      const top = state.objects.slice(-ids.size);
      if (top.every(object => ids.has(object.id))) return state;
      return { ...state, objects: [...state.objects.filter(o => !ids.has(o.id)), ...state.objects.filter(o => ids.has(o.id))] };
    }
    case "camera":
      return { ...state, camera: action.camera };
    case "replace":
      return action.document;
  }
}

function withRect(object: BoardObject, rect: Partial<Rect>): BoardObject {
  const min = MIN_SIZE[object.kind];
  const next = {
    ...object,
    x: Math.round(rect.x ?? object.x),
    y: Math.round(rect.y ?? object.y),
    width: Math.round(Math.max(min.width, rect.width ?? object.width)),
    height: Math.round(Math.max(min.height, rect.height ?? object.height)),
  };
  const same = next.x === object.x && next.y === object.y && next.width === object.width && next.height === object.height;
  return same ? object : next;
}

function mapObjects(state: BoardDocument, change: (object: BoardObject) => BoardObject): BoardDocument {
  let changed = false;
  const objects = state.objects.map(object => {
    const next = change(object);
    changed ||= next !== object;
    return next;
  });
  return changed ? { ...state, objects } : state;
}
