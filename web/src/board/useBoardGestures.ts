import {
  useCallback, useEffect, useRef, useState,
  type Dispatch, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent, type PointerEvent,
} from "react";
import { isEditable } from "../lib/dom";
import { startPointerDrag } from "../lib/pointerDrag";
import { isContextMenuKey, useContextMenu } from "../menus/ContextMenu";
import type { MenuItem } from "../menus/types";
import { intersects, normalizeRect, panBy, screenToWorld, zoomAt } from "./camera";
import type { BoardObject, Camera, Point, Rect } from "./model";
import type { BoardAction } from "./reducer";
import type { BoardRefs } from "./useBoardRefs";
import { wheelPixels, wheelZoomFactor, ZOOM_STEP } from "../lib/zoomInput";
import type { CameraControls } from "./useCameraControls";
import { useTouchGestures } from "./useTouchGestures";

const KEY_PAN = 80;
const MOVING_SETTLE_MS = 160;
/**
 * Wheel events closer together than this, with the pointer still, are one
 * gesture. A trackpad swipe and its momentum arrive every frame, and the
 * pointer doesn't move while two fingers scroll.
 */
const WHEEL_GESTURE_GAP_MS = 250;
const WHEEL_GESTURE_SLOP = 4;
/** Pixels the pointer travels before a press on the board becomes a drag. */
const DRAG_THRESHOLD = 3;

interface GestureOptions {
  setCamera: (camera: Camera) => void;
  dispatch: Dispatch<BoardAction>;
  onSelectionChange: (ids: ReadonlySet<string>) => void;
  canvasMenu: (world: Point) => MenuItem[];
}

/** Empty board, as opposed to an object or control on it. */
function isSurface(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && target.hasAttribute("data-board-surface");
}

/** A marquee picks objects it touches, but a group only when it covers the whole group. */
function caughtBy(rect: Rect, object: BoardObject): boolean {
  if (object.kind !== "group") return intersects(object, rect);
  return object.x >= rect.x && object.y >= rect.y && object.x + object.width <= rect.x + rect.width && object.y + object.height <= rect.y + rect.height;
}

/**
 * Where holding Space means "pan" rather than its usual job: on the board, an
 * object's label, or with nothing focused. In a folder list Space is Quick
 * Look, on a player it plays, on a button it presses.
 */
function spacePansFrom(target: EventTarget | null, viewport: HTMLElement | null): boolean {
  return target === document.body || target === viewport
    || (target instanceof Element && target.closest("[data-label-handle]") !== null);
}

/** Swallows the click a middle-button pan would otherwise deliver to whatever it ended over. */
function suppressNextAuxClick() {
  const swallow = (event: Event) => {
    event.preventDefault();
    event.stopPropagation();
  };
  window.addEventListener("auxclick", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("auxclick", swallow, { capture: true }), 0);
}

/** The scroll area under `element` (up to the board) that can still scroll in this direction, if any. */
function scrollAreaFor(element: Element | null, boundary: Element, dx: number, dy: number): HTMLElement | null {
  for (let node = element; node && node !== boundary; node = node.parentElement) {
    if (!(node instanceof HTMLElement) || !node.hasAttribute("data-scroll-area")) continue;
    if (dy > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) return node;
    if (dy < 0 && node.scrollTop > 0) return node;
    if (dx > 0 && node.scrollLeft + node.clientWidth < node.scrollWidth - 1) return node;
    if (dx < 0 && node.scrollLeft > 0) return node;
  }
  return null;
}

/** Who a wheel gesture belongs to: a scroll area, or the board (null). */
interface WheelGesture {
  owner: HTMLElement | null;
  time: number;
  x: number;
  y: number;
}

/**
 * Input on the board itself: wheel and keyboard navigation, panning, marquee
 * selection, zoom shortcuts and the board's context menu.
 */
export function useBoardGestures(refs: BoardRefs, controls: CameraControls, { setCamera, dispatch, onSelectionChange, canvasMenu }: GestureOptions) {
  const { clientToViewport, clientToWorld, fitAll, fitSelection, viewportSize, zoomBy, zoomTo } = controls;
  const [moving, setMoving] = useState(false);
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const movingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const spaceHeld = useRef(false);
  const contextMenu = useContextMenu();

  // While the camera moves, the world layer is promoted for smooth compositing.
  // Afterwards the promotion is dropped so text re-rasterizes crisply.
  const markMoving = useCallback(() => {
    setMoving(true);
    clearTimeout(movingTimer.current);
    movingTimer.current = setTimeout(() => setMoving(false), MOVING_SETTLE_MS);
  }, []);

  useEffect(() => () => clearTimeout(movingTimer.current), []);

  useTouchGestures(refs, { setCamera, markMoving, clientToViewport });

  // Holding Space turns any drag on the board into a pan, even over objects,
  // as in design tools; the open hand shows it's armed.
  useEffect(() => {
    const viewport = refs.viewport.current;
    if (!viewport) return;
    const element = viewport;
    function release() {
      spaceHeld.current = false;
      element.removeAttribute("data-space-pan");
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.code !== "Space" || event.metaKey || event.ctrlKey || event.altKey || !spacePansFrom(event.target, element)) return;
      event.preventDefault();
      spaceHeld.current = true;
      element.setAttribute("data-space-pan", "");
    }
    function onKeyUp(event: KeyboardEvent) {
      if (event.code === "Space") release();
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", release);
    };
  }, [refs.viewport]);

  // Wheel: ⌘/Ctrl (and trackpad pinch, which arrives as ctrl+wheel) zooms
  // around the pointer; otherwise scroll areas scroll and the board pans.
  //
  // A whole gesture goes to whichever it started on, as macOS does with
  // nested scroll views. A swipe that scrolls a list to its end stops there
  // instead of carrying on into a pan, and a pan that slides a list under the
  // pointer keeps panning instead of scrolling it.
  useEffect(() => {
    const viewport = refs.viewport.current;
    if (!viewport) return;
    const element = viewport;
    let gesture: WheelGesture | null = null;
    function onWheel(event: WheelEvent) {
      const { x: dx, y: dy } = wheelPixels(event);
      if (event.ctrlKey || event.metaKey) {
        gesture = null;
        event.preventDefault();
        const camera = refs.camera.current;
        setCamera(zoomAt(camera, camera.zoom * wheelZoomFactor(event), clientToViewport(event.clientX, event.clientY)));
        markMoving();
        return;
      }
      const continues = gesture !== null
        && event.timeStamp - gesture.time < WHEEL_GESTURE_GAP_MS
        && Math.abs(event.clientX - gesture.x) <= WHEEL_GESTURE_SLOP
        && Math.abs(event.clientY - gesture.y) <= WHEEL_GESTURE_SLOP
        && (gesture.owner === null || gesture.owner.isConnected);
      const owner = continues ? gesture!.owner : scrollAreaFor(event.target as Element, element, dx, dy);
      gesture = { owner, time: event.timeStamp, x: event.clientX, y: event.clientY };
      if (owner) {
        // At its end the area simply stops; the board doesn't take over mid-gesture.
        if (!scrollAreaFor(owner, element, dx, dy)) event.preventDefault();
        return;
      }
      event.preventDefault();
      setCamera(panBy(refs.camera.current, dx, dy));
      markMoving();
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [clientToViewport, markMoving, refs.camera, refs.viewport, setCamera]);

  // Holding Shift turns a drag on empty board into a marquee; say so with the cursor.
  useEffect(() => {
    const viewport = refs.viewport.current;
    if (!viewport) return;
    const element = viewport;
    const track = (event: KeyboardEvent) => element.toggleAttribute("data-marquee", event.shiftKey);
    const clear = () => element.removeAttribute("data-marquee");
    window.addEventListener("keydown", track);
    window.addEventListener("keyup", track);
    window.addEventListener("blur", clear);
    return () => {
      window.removeEventListener("keydown", track);
      window.removeEventListener("keyup", track);
      window.removeEventListener("blur", clear);
    };
  }, [refs.viewport]);

  // ⌘+ and ⌘− zoom the board rather than the page, as in design tools; the
  // ⇧ shortcuts work anywhere outside text fields.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const command = event.metaKey || event.ctrlKey;
      if (command && !event.altKey && (event.key === "=" || event.key === "+")) {
        event.preventDefault();
        zoomBy(ZOOM_STEP);
        return;
      }
      if (command && !event.altKey && (event.key === "-" || event.key === "_")) {
        event.preventDefault();
        zoomBy(1 / ZOOM_STEP);
        return;
      }
      if (isEditable(event.target) || command || event.altKey) return;
      if (event.shiftKey && event.code === "Digit0") zoomTo(1);
      else if (event.shiftKey && event.code === "Digit1") fitAll();
      else if (event.shiftKey && event.code === "Digit2") fitSelection();
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fitAll, fitSelection, zoomBy, zoomTo]);

  function selectWithMarquee(event: PointerEvent<HTMLDivElement>) {
    const start = clientToWorld(event.clientX, event.clientY);
    const base = new Set(refs.selection.current);
    startPointerDrag(event, {
      threshold: DRAG_THRESHOLD,
      cursor: "crosshair",
      onMove: (_dx, _dy, move) => {
        const rect = normalizeRect(start, clientToWorld(move.clientX, move.clientY));
        setMarquee(rect);
        const hits = refs.objects.current.filter(object => caughtBy(rect, object)).map(object => object.id);
        onSelectionChange(new Set([...base, ...hits]));
      },
      onEnd: () => setMarquee(null),
      onCancel: () => {
        setMarquee(null);
        onSelectionChange(base);
      },
    });
  }

  // A click on empty board clears the selection; a drag pans. The middle
  // button and Space-drag pan anywhere, even over objects, and a click with
  // them changes nothing (a middle-click on a folder opens it in a frame).
  function pan(event: PointerEvent<HTMLDivElement>, anywhere: boolean) {
    const startCamera = refs.camera.current;
    startPointerDrag(event, {
      threshold: DRAG_THRESHOLD,
      cursor: "grabbing",
      onMove: (dx, dy) => {
        setCamera({ ...startCamera, x: startCamera.x - dx / startCamera.zoom, y: startCamera.y - dy / startCamera.zoom });
        markMoving();
      },
      onEnd: (_up, dragged) => {
        if (dragged && event.button === 1) suppressNextAuxClick();
        if (!dragged && !anywhere) onSelectionChange(new Set());
      },
    });
  }

  function onPointerDownCapture(event: PointerEvent<HTMLDivElement>) {
    if (!spaceHeld.current || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    pan(event, true);
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    const middle = event.button === 1;
    if (!middle && (event.button !== 0 || !isSurface(event.target))) return;
    event.preventDefault();
    refs.viewport.current?.focus({ preventScroll: true });
    if (event.shiftKey && !middle) selectWithMarquee(event);
    else pan(event, middle);
  }

  function onDoubleClick(event: MouseEvent<HTMLDivElement>) {
    if (isSurface(event.target)) fitAll();
  }

  function onContextMenu(event: MouseEvent<HTMLDivElement>) {
    if (!isSurface(event.target)) return;
    event.preventDefault();
    contextMenu.open({ x: event.clientX, y: event.clientY }, canvasMenu(clientToWorld(event.clientX, event.clientY)), "Board");
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.target !== refs.viewport.current) return;
    const step = event.shiftKey ? KEY_PAN * 4 : KEY_PAN;
    const camera = refs.camera.current;
    const size = viewportSize();
    const center = { x: size.width / 2, y: size.height / 2 };
    const selection = refs.selection.current;
    switch (event.key) {
      case "ArrowLeft": setCamera(panBy(camera, -step, 0)); break;
      case "ArrowRight": setCamera(panBy(camera, step, 0)); break;
      case "ArrowUp": setCamera(panBy(camera, 0, -step)); break;
      case "ArrowDown": setCamera(panBy(camera, 0, step)); break;
      case "+":
      case "=": zoomBy(ZOOM_STEP); break;
      case "-": zoomBy(1 / ZOOM_STEP); break;
      case "Escape":
        // Nothing to clear: leave Esc to whoever else wants it.
        if (selection.size === 0) return;
        onSelectionChange(new Set());
        break;
      case "Delete":
      case "Backspace":
        if (selection.size === 0) return;
        dispatch({ type: "remove", ids: [...selection] });
        onSelectionChange(new Set());
        break;
      case "a":
        if (!(event.metaKey || event.ctrlKey)) return;
        onSelectionChange(new Set(refs.objects.current.map(object => object.id)));
        break;
      default:
        if (!isContextMenuKey(event)) return;
        contextMenu.open(center, canvasMenu(screenToWorld(camera, center)), "Board");
    }
    event.preventDefault();
  }

  return {
    moving,
    marquee,
    surfaceHandlers: { onPointerDownCapture, onPointerDown, onDoubleClick, onContextMenu, onKeyDown },
  };
}
