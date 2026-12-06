import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { isEditable } from "../lib/dom";
import { viewerZoomKey, wheelPixels, wheelZoomFactor, ZOOM_STEP } from "../lib/zoomInput";
import { IconButton } from "../ui/Button";
import { FITTED, isZoomed, panBy, rotate, scaleOf, toggleZoom, zoomBy, type Geometry, type ImageView, type Offset, type Size } from "./imageView";
import { ViewerTools, ZoomReadout } from "./ViewerTools";
import styles from "./media.module.css";

interface ZoomableImageProps {
  source: string;
  name: string;
  onError: () => void;
}

/** Pixels a press may travel and still count as a click or tap. */
const TAP_SLOP = 4;
const DOUBLE_TAP_MS = 300;
const CENTRE: Offset = { x: 0, y: 0 };

/**
 * A picture in Quick Look that zooms (pinch, ⌃-scroll, + and −, or a click),
 * pans (drag or scroll once zoomed) and turns (R). The view is not saved:
 * every file opens fitted and upright.
 */
export function ZoomableImage({ source, name, onError }: ZoomableImageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const [stage, setStage] = useState<Size | null>(null);
  const [natural, setNatural] = useState<Size | null>(null);
  const [view, setView] = useState<ImageView>(FITTED);
  // Clicks, keys and rotation glide; direct manipulation follows the hand.
  const [animated, setAnimated] = useState(false);
  const [dragging, setDragging] = useState(false);
  const geometry: Geometry | null = stage && natural ? { stage, natural } : null;
  const geometryRef = useRef(geometry);
  useLayoutEffect(() => {
    geometryRef.current = geometry;
  });

  function update(change: (view: ImageView, geometry: Geometry) => ImageView, animate: boolean) {
    const current = geometryRef.current;
    if (!current) return;
    setAnimated(animate);
    setView(previous => change(previous, current));
  }

  function offsetOf(clientX: number, clientY: number): Offset {
    const rect = stageRef.current!.getBoundingClientRect();
    return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
  }

  useLayoutEffect(() => {
    const element = stageRef.current!;
    const measure = () => setStage({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // A pinch on a trackpad arrives as a wheel event with ⌃ held. Listening
  // directly lets it be cancelled, so the page itself never zooms.
  useEffect(() => {
    const element = stageRef.current!;
    function onWheel(event: WheelEvent) {
      const current = geometryRef.current;
      if (!current) return;
      event.preventDefault();
      if (event.ctrlKey) {
        const at = offsetOf(event.clientX, event.clientY);
        update(view => zoomBy(view, wheelZoomFactor(event), at, current), false);
      } else {
        const { x, y } = wheelPixels(event);
        update(view => (isZoomed(view, current) ? panBy(view, -x, -y, current) : view), false);
      }
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const zoom = viewerZoomKey(event);
      if (zoom === "in") update((view, current) => zoomBy(view, ZOOM_STEP, CENTRE, current), true);
      else if (zoom === "out") update((view, current) => zoomBy(view, 1 / ZOOM_STEP, CENTRE, current), true);
      else if (zoom === "fit") update(view => ({ ...view, scale: null, x: 0, y: 0 }), true);
      else if ((event.key === "r" || event.key === "R") && !event.metaKey && !event.ctrlKey && !event.altKey && !isEditable(event.target)) {
        update(view => rotate(view, event.shiftKey ? -1 : 1), true);
      } else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const pointers = useRef(new Map<number, Offset>());
  // `onImage` is noted on press: once the stage captures the pointer, later events target the stage.
  const gesture = useRef({ moved: false, onImage: false, startX: 0, startY: 0, distance: 0, middle: CENTRE });
  const lastTap = useRef(0);

  function pair(): [Offset, Offset] | null {
    const [a, b] = [...pointers.current.values()];
    return a && b ? [a, b] : null;
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // The tools are portalled into the Quick Look header, but React still
    // bubbles their events here; they must stay plain button presses.
    if (!(event.target instanceof Node) || !stageRef.current?.contains(event.target)) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const two = pair();
    if (two) {
      const [a, b] = two;
      gesture.current = { ...gesture.current, moved: true, distance: Math.hypot(a.x - b.x, a.y - b.y), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    } else {
      gesture.current = { moved: false, onImage: event.target === imageRef.current, startX: event.clientX, startY: event.clientY, distance: 0, middle: CENTRE };
    }
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const state = gesture.current;
    const two = pair();
    if (two) {
      const [a, b] = two;
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const factor = state.distance > 0 ? distance / state.distance : 1;
      const at = offsetOf(middle.x, middle.y);
      const shift = { x: middle.x - state.middle.x, y: middle.y - state.middle.y };
      update((view, current) => panBy(zoomBy(view, factor, at, current), shift.x, shift.y, current), false);
      gesture.current = { ...state, distance, middle };
      return;
    }
    if (!state.moved && Math.hypot(event.clientX - state.startX, event.clientY - state.startY) < TAP_SLOP) return;
    state.moved = true;
    const current = geometryRef.current;
    if (!current || !isZoomed(view, current)) return;
    setDragging(true);
    update((view, geometry) => panBy(view, event.clientX - previous.x, event.clientY - previous.y, geometry), false);
  }

  function onPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    if (pointers.current.size > 0) return;
    setDragging(false);
    if (gesture.current.moved || event.type === "pointercancel") return;
    const at = offsetOf(event.clientX, event.clientY);
    if (event.pointerType === "touch") {
      // One tap does nothing on touch, so a stray touch never jumps the view.
      if (event.timeStamp - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        update((view, current) => toggleZoom(view, at, current), true);
      } else {
        lastTap.current = event.timeStamp;
      }
    } else if (gesture.current.onImage) {
      update((view, current) => toggleZoom(view, at, current), true);
    }
  }

  const scale = geometry ? scaleOf(view, geometry) : null;
  const zoomed = geometry ? isZoomed(view, geometry) : false;
  const imageStyle = natural && scale !== null
    ? {
        width: natural.width * scale,
        height: natural.height * scale,
        transform: `translate(-50%, -50%) translate(${view.x}px, ${view.y}px) rotate(${view.rotation}deg)`,
      }
    : undefined;

  return (
    <div
      ref={stageRef}
      className={styles.zoomStage}
      data-zoomed={zoomed || undefined}
      data-dragging={dragging || undefined}
      data-animated={animated || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      <img
        ref={imageRef}
        className={styles.zoomImage}
        src={source}
        alt={name}
        draggable={false}
        data-sized={imageStyle ? "" : undefined}
        style={imageStyle}
        onLoad={event => setNatural({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
        onError={onError}
      />
      <ViewerTools>
        <ZoomReadout
          scale={scale}
          title={zoomed ? "Fit to window (0)" : "Zoom to actual size (click the picture)"}
          onClick={() => update((view, current) => toggleZoom(view, CENTRE, current), true)}
        />
        <IconButton icon="rotate" label="Rotate" shortcut="R" disabled={!geometry} onClick={() => update(view => rotate(view, 1), true)} />
      </ViewerTools>
    </div>
  );
}
