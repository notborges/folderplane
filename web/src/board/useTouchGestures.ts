import { useEffect } from "react";
import { cancelPointerDrags } from "../lib/pointerDrag";
import { panBy, zoomAt } from "./camera";
import type { Camera, Point } from "./model";
import type { BoardRefs } from "./useBoardRefs";

/** How long a finger rests before a press becomes a long-press (the touch context menu). */
const LONG_PRESS_MS = 500;
/** Movement that turns a press into a drag instead. */
const LONG_PRESS_SLOP = 8;
/** A long-press and the browser's own touch context menu arrive close together; one menu is enough. */
const DUPLICATE_MENU_MS = 1000;

interface TouchOptions {
  setCamera: (camera: Camera) => void;
  markMoving: () => void;
  clientToViewport: (clientX: number, clientY: number) => Point;
}

/**
 * Touch on tablets: two fingers pinch to zoom and move together to pan,
 * anywhere on the board; a long-press opens the context menu of whatever is
 * under the finger. One finger keeps its usual meaning (pan empty board,
 * drag labels, scroll lists).
 */
export function useTouchGestures(refs: BoardRefs, { setCamera, markMoving, clientToViewport }: TouchOptions) {
  useEffect(() => {
    const viewport = refs.viewport.current;
    if (!viewport) return;
    const element = viewport;
    const touches = new Map<number, Point>();
    let pinch: { distance: number; centre: Point; camera: Camera } | null = null;
    let press: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
    let menuOpenedAt = -Infinity;

    function cancelPress() {
      if (press) clearTimeout(press.timer);
      press = null;
    }

    function spread() {
      const [a, b] = [...touches.values()] as [Point, Point];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
    }

    function onDown(event: PointerEvent) {
      if (event.pointerType !== "touch") return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (touches.size === 1) {
        const target = event.target as Element;
        const { clientX, clientY } = event;
        press = {
          id: event.pointerId,
          x: clientX,
          y: clientY,
          timer: setTimeout(() => {
            press = null;
            menuOpenedAt = performance.now();
            cancelPointerDrags();
            target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY }));
          }, LONG_PRESS_MS),
        };
      } else if (touches.size === 2) {
        // A second finger takes over from whatever the first one started.
        cancelPress();
        cancelPointerDrags();
        const { x, y, distance } = spread();
        pinch = { distance: Math.max(1, distance), centre: clientToViewport(x, y), camera: refs.camera.current };
      }
    }

    function onMove(event: PointerEvent) {
      if (!touches.has(event.pointerId)) return;
      touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (press?.id === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP) cancelPress();
      if (!pinch || touches.size < 2) return;
      // Zoom around where the fingers started, then follow them as they move together.
      const { x, y, distance } = spread();
      const centre = clientToViewport(x, y);
      const zoomed = zoomAt(pinch.camera, pinch.camera.zoom * (distance / pinch.distance), pinch.centre);
      setCamera(panBy(zoomed, pinch.centre.x - centre.x, pinch.centre.y - centre.y));
      markMoving();
    }

    function onUp(event: PointerEvent) {
      touches.delete(event.pointerId);
      if (press?.id === event.pointerId) cancelPress();
      if (touches.size < 2) pinch = null;
    }

    function onContextMenu(event: MouseEvent) {
      if (!event.isTrusted) return;
      // The browser opened its own touch menu first: let it, and skip ours.
      if (press) {
        cancelPress();
        menuOpenedAt = performance.now();
        return;
      }
      if (performance.now() - menuOpenedAt < DUPLICATE_MENU_MS) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("contextmenu", onContextMenu, true);
    window.addEventListener("pointermove", onMove, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      cancelPress();
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("contextmenu", onContextMenu, true);
      window.removeEventListener("pointermove", onMove, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
    };
  }, [clientToViewport, markMoving, refs.camera, refs.viewport, setCamera]);
}
