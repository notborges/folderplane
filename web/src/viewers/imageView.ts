export interface Size {
  width: number;
  height: number;
}

/** A point relative to the centre of the stage, in screen pixels. */
export interface Offset {
  x: number;
  y: number;
}

/**
 * How a zoomable picture is shown. `scale` is screen pixels per image pixel,
 * or null to fit the stage (following it as it resizes). `x` and `y` move the
 * picture's centre from the stage's centre. `rotation` is in degrees and only
 * ever grows or shrinks by quarter turns, so animating it never spins back.
 */
export interface ImageView {
  scale: number | null;
  x: number;
  y: number;
  rotation: number;
}

export const FITTED: ImageView = { scale: null, x: 0, y: 0, rotation: 0 };
export const MAX_SCALE = 8;

export interface Geometry {
  natural: Size;
  stage: Size;
}

function turned({ width, height }: Size, rotation: number): Size {
  return Math.abs(rotation / 90) % 2 === 1 ? { width: height, height: width } : { width, height };
}

/** The scale that fits the turned picture in the stage, never enlarging it. */
export function fitScale({ natural, stage }: Geometry, rotation: number): number {
  const size = turned(natural, rotation);
  if (size.width === 0 || size.height === 0) return 1;
  return Math.min(stage.width / size.width, stage.height / size.height, 1);
}

export function scaleOf(view: ImageView, geometry: Geometry): number {
  return view.scale ?? fitScale(geometry, view.rotation);
}

export function isZoomed(view: ImageView, geometry: Geometry): boolean {
  return view.scale !== null && view.scale > fitScale(geometry, view.rotation) + 1e-6;
}

/** Keeps the picture covering the stage where it's larger, and centred where it's smaller. */
function clamp(view: ImageView, geometry: Geometry): ImageView {
  const scale = scaleOf(view, geometry);
  const size = turned(geometry.natural, view.rotation);
  const spareX = Math.max(0, (size.width * scale - geometry.stage.width) / 2);
  const spareY = Math.max(0, (size.height * scale - geometry.stage.height) / 2);
  return { ...view, x: Math.min(spareX, Math.max(-spareX, view.x)), y: Math.min(spareY, Math.max(-spareY, view.y)) };
}

/** Zooms so the picture point under `at` stays under it. Zooming out past the fit returns to fitting. */
export function zoomTo(view: ImageView, scale: number, at: Offset, geometry: Geometry): ImageView {
  const fit = fitScale(geometry, view.rotation);
  const next = Math.min(Math.max(scale, fit), Math.max(MAX_SCALE, fit));
  if (next <= fit + 1e-6) return { ...view, scale: null, x: 0, y: 0 };
  const ratio = next / scaleOf(view, geometry);
  return clamp({ ...view, scale: next, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio }, geometry);
}

export function zoomBy(view: ImageView, factor: number, at: Offset, geometry: Geometry): ImageView {
  return zoomTo(view, scaleOf(view, geometry) * factor, at, geometry);
}

export function panBy(view: ImageView, dx: number, dy: number, geometry: Geometry): ImageView {
  return clamp({ ...view, x: view.x + dx, y: view.y + dy }, geometry);
}

/**
 * Click to zoom: a fitted picture goes to actual size (or double, if it's
 * small enough to be shown at actual size already) around the click; a
 * zoomed one fits again.
 */
export function toggleZoom(view: ImageView, at: Offset, geometry: Geometry): ImageView {
  if (isZoomed(view, geometry)) return { ...view, scale: null, x: 0, y: 0 };
  const fit = fitScale(geometry, view.rotation);
  return zoomTo(view, fit < 1 ? 1 : 2, at, geometry);
}

/** Rotating shows the whole picture again. */
export function rotate(view: ImageView, quarterTurns: 1 | -1): ImageView {
  return { scale: null, x: 0, y: 0, rotation: view.rotation + quarterTurns * 90 };
}
