import { useMemo, type Dispatch } from "react";
import { createId } from "../lib/id";
import { startPointerDrag } from "../lib/pointerDrag";
import type { Arrangement, BoardInteraction } from "./BoardContext";
import { boundsOf } from "./camera";
import { markFresh } from "./fresh";
import {
  alignRects, distributeRects, membersOf, resizeParts, resizeRect, snapToNeighbours, tidyRects,
  type Guide, type ResizeEdge,
} from "./geometry";
import type { BoardObject, GroupObject, Rect } from "./model";
import type { BoardAction } from "./reducer";
import type { BoardRefs } from "./useBoardRefs";
import { LABEL_SPACE, type CameraControls } from "./useCameraControls";

/** Kept for the whole resize, so the arrow doesn't flicker when the pointer outruns the grip. */
const RESIZE_CURSORS: Record<ResizeEdge, string> = {
  n: "ns-resize", s: "ns-resize", e: "ew-resize", w: "ew-resize",
  ne: "nesw-resize", sw: "nesw-resize", nw: "nwse-resize", se: "nwse-resize",
};
/** How close, on screen, an edge must come to a neighbour's before it snaps there. */
const SNAP_DISTANCE = 8;
/** Room a new group leaves around the objects it is made from; the top also clears their labels. */
const GROUP_PADDING = 32;

interface InteractionOptions {
  dispatch: Dispatch<BoardAction>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  toggleFocus: (id: string) => void;
  showGuides: (guides: Guide[]) => void;
}

/** ⌘ (or Ctrl) during a drag turns snapping off. */
function isFree(event: PointerEvent): boolean {
  return event.metaKey || event.ctrlKey;
}

/** The ids to move: the given ones plus everything inside any group among them. */
function withMembers(ids: readonly string[], objects: readonly BoardObject[]): Set<string> {
  const moving = new Set(ids);
  for (const object of objects) {
    if (moving.has(object.id) && object.kind === "group") membersOf(object, objects).forEach(member => moving.add(member.id));
  }
  return moving;
}

/** What an object on the board can ask of it: selection, moving, resizing, focus, arranging and grouping. */
export function useObjectInteraction(refs: BoardRefs, controls: CameraControls, options: InteractionOptions): BoardInteraction {
  const { clientToWorld } = controls;
  const { dispatch, onSelectionChange, toggleFocus, showGuides } = options;

  return useMemo<BoardInteraction>(() => {
    const selectionFor = (id: string) => (refs.selection.current.has(id) ? [...refs.selection.current] : [id]);

    return {
      camera: () => refs.camera.current,
      screenToWorld: point => clientToWorld(point.x, point.y),
      selection: () => refs.selection.current,

      select: (id, mode) => {
        const current = refs.selection.current;
        if (mode === "toggle") {
          const next = new Set(current);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          onSelectionChange(next);
        } else if (mode === "replace" || !current.has(id)) {
          onSelectionChange(new Set([id]));
        }
        // Groups keep their place behind everything; raising one would only reorder groups.
        if (refs.objects.current.find(object => object.id === id)?.kind !== "group") dispatch({ type: "raise", ids: [id] });
      },

      // Dragging a selected object moves the whole selection, and a group
      // carries whatever sits inside it. Edges and centres snap to nearby
      // neighbours with a guide; holding ⌘ or Ctrl moves freely. (Shift is
      // taken: pressing it adds the object to the selection.)
      beginMove: (id, event) => {
        const objects = refs.objects.current;
        const moving = withMembers(selectionFor(id), objects);
        const starts = objects.filter(object => moving.has(object.id)).map(({ id: objectId, x, y, width, height }) => ({ id: objectId, x, y, width, height }));
        const others = objects.filter(object => !moving.has(object.id));
        const bounds = boundsOf(starts);
        const zoom = refs.camera.current.zoom;
        startPointerDrag(event, {
          threshold: 2,
          cursor: "grabbing",
          onMove: (dx, dy, move) => {
            let offsetX = dx / zoom;
            let offsetY = dy / zoom;
            if (!isFree(move) && bounds) {
              const moved = { ...bounds, x: bounds.x + offsetX, y: bounds.y + offsetY };
              const snapped = snapToNeighbours(moved, others, SNAP_DISTANCE / zoom);
              offsetX += snapped.dx;
              offsetY += snapped.dy;
              showGuides(snapped.guides);
            } else {
              showGuides([]);
            }
            dispatch({ type: "setRects", rects: starts.map(start => ({ id: start.id, x: start.x + offsetX, y: start.y + offsetY })) });
          },
          onEnd: () => showGuides([]),
          onCancel: () => {
            showGuides([]);
            dispatch({ type: "setRects", rects: starts });
          },
        });
      },

      beginResize: (id, edge, event) => {
        const objects = refs.objects.current;
        const object = objects.find(candidate => candidate.id === id);
        if (!object) return;
        const start = { x: object.x, y: object.y, width: object.width, height: object.height };
        const others = objects.filter(candidate => candidate.id !== id);
        const zoom = refs.camera.current.zoom;
        startPointerDrag(event, {
          cursor: RESIZE_CURSORS[edge],
          onMove: (dx, dy, move) => {
            let rect: Rect = resizeRect(start, edge, dx / zoom, dy / zoom, object.kind);
            if (!isFree(move)) {
              const snapped = snapToNeighbours(rect, others, SNAP_DISTANCE / zoom, resizeParts(edge));
              if (snapped.guides.length > 0) rect = resizeRect(start, edge, dx / zoom + snapped.dx, dy / zoom + snapped.dy, object.kind);
              showGuides(snapped.guides);
            } else {
              showGuides([]);
            }
            dispatch({ type: "setRects", rects: [{ id, ...rect }] });
          },
          onEnd: () => showGuides([]),
          onCancel: () => {
            showGuides([]);
            dispatch({ type: "setRects", rects: [{ id, ...start }] });
          },
        });
      },

      nudge: (id, dx, dy) => {
        const objects = refs.objects.current;
        const moving = withMembers(selectionFor(id), objects);
        dispatch({
          type: "setRects",
          rects: objects.filter(object => moving.has(object.id)).map(object => ({ id: object.id, x: object.x + dx, y: object.y + dy })),
        });
      },

      toggleFocus,

      remove: ids => {
        dispatch({ type: "remove", ids });
        onSelectionChange(new Set([...refs.selection.current].filter(id => !ids.includes(id))));
      },

      arrange: (ids, arrangement: Arrangement) => {
        const rects = refs.objects.current.filter(object => ids.includes(object.id));
        const placed = arrangement === "tidy" ? tidyRects(rects, GROUP_PADDING, LABEL_SPACE)
          : arrangement === "distribute-x" ? distributeRects(rects, "x")
            : arrangement === "distribute-y" ? distributeRects(rects, "y")
              : alignRects(rects, arrangement);
        dispatch({ type: "setRects", rects: placed });
      },

      group: ids => {
        const bounds = boundsOf(refs.objects.current.filter(object => ids.includes(object.id)));
        if (!bounds) return;
        const group: GroupObject = {
          id: createId("group"),
          kind: "group",
          name: "",
          x: bounds.x - GROUP_PADDING,
          y: bounds.y - GROUP_PADDING - LABEL_SPACE,
          width: bounds.width + GROUP_PADDING * 2,
          height: bounds.height + GROUP_PADDING * 2 + LABEL_SPACE,
        };
        markFresh(group.id);
        dispatch({ type: "add", objects: [group] });
        onSelectionChange(new Set([group.id]));
      },
    };
  }, [clientToWorld, dispatch, onSelectionChange, refs.camera, refs.objects, refs.selection, showGuides, toggleFocus]);
}
