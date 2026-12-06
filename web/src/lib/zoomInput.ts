import { isEditable } from "./dom";

/** One step of the zoom buttons and keys, on the board and in viewers. */
export const ZOOM_STEP = 1.25;

const LINE_PIXELS = 16;
const PAGE_PIXELS = 400;
const WHEEL_ZOOM_SPEED = 0.008;
/** The largest zoom step one wheel event may take, so a fast flick stays controllable. */
const WHEEL_ZOOM_CLAMP = 60;

/** Wheel travel in pixels, whatever unit the device reports. */
export function wheelPixels(event: WheelEvent): { x: number; y: number } {
  const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? LINE_PIXELS : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? PAGE_PIXELS : 1;
  return { x: event.deltaX * unit, y: event.deltaY * unit };
}

/** The zoom factor for a ⌘/⌃-scroll, which is also how a trackpad pinch arrives. */
export function wheelZoomFactor(event: WheelEvent): number {
  const delta = Math.max(-WHEEL_ZOOM_CLAMP, Math.min(WHEEL_ZOOM_CLAMP, wheelPixels(event).y));
  return Math.exp(-delta * WHEEL_ZOOM_SPEED);
}

/**
 * + − and 0 in a viewer: zoom in, out, or fit again. Keys with a modifier,
 * or typed into a field, are left alone.
 */
export function viewerZoomKey(event: KeyboardEvent): "in" | "out" | "fit" | null {
  if (event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented || isEditable(event.target)) return null;
  if (event.key === "+" || event.key === "=") return "in";
  if (event.key === "-" || event.key === "_") return "out";
  if (event.key === "0") return "fit";
  return null;
}
