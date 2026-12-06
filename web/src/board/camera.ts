import { ZOOM_MAX, ZOOM_MIN, type Camera, type Point, type Rect } from "./model";

export function clampZoom(zoom: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom));
}

export function screenToWorld(camera: Camera, point: Point): Point {
  return { x: camera.x + point.x / camera.zoom, y: camera.y + point.y / camera.zoom };
}

export function worldToScreen(camera: Camera, point: Point): Point {
  return { x: (point.x - camera.x) * camera.zoom, y: (point.y - camera.y) * camera.zoom };
}

/** Zooms so the world point under `anchor` (screen space) stays put. */
export function zoomAt(camera: Camera, zoom: number, anchor: Point): Camera {
  const next = clampZoom(zoom);
  const world = screenToWorld(camera, anchor);
  return { x: world.x - anchor.x / next, y: world.y - anchor.y / next, zoom: next };
}

export function panBy(camera: Camera, dxScreen: number, dyScreen: number): Camera {
  return { ...camera, x: camera.x + dxScreen / camera.zoom, y: camera.y + dyScreen / camera.zoom };
}

/** The camera that frames `rect` inside a viewport, never zooming past 100%. */
export function fitRect(rect: Rect, viewport: { width: number; height: number }, padding = 64): Camera {
  const zoom = clampZoom(Math.min(
    1,
    (viewport.width - padding * 2) / Math.max(rect.width, 1),
    (viewport.height - padding * 2) / Math.max(rect.height, 1),
  ));
  return {
    x: rect.x + rect.width / 2 - viewport.width / 2 / zoom,
    y: rect.y + rect.height / 2 - viewport.height / 2 / zoom,
    zoom,
  };
}

export function boundsOf(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    top = Math.min(top, rect.y);
    right = Math.max(right, rect.x + rect.width);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function visibleWorldRect(camera: Camera, viewport: { width: number; height: number }): Rect {
  return { x: camera.x, y: camera.y, width: viewport.width / camera.zoom, height: viewport.height / camera.zoom };
}

export function intersects(a: Rect, b: Rect, margin = 0): boolean {
  return a.x - margin < b.x + b.width && a.x + a.width + margin > b.x
    && a.y - margin < b.y + b.height && a.y + a.height + margin > b.y;
}

export function normalizeRect(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}
