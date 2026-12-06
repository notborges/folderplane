import { MIN_SIZE, type BoardObject, type Rect } from "./model";

export type ResizeEdge = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

export const RESIZE_EDGES: readonly ResizeEdge[] = ["n", "s", "e", "w", "ne", "nw", "se", "sw"];

/** Drags one or two edges while the opposite edges stay fixed. */
export function resizeRect(start: Rect, edge: ResizeEdge, dx: number, dy: number, kind: BoardObject["kind"]): Rect {
  const min = MIN_SIZE[kind];
  let { x, y, width, height } = start;
  if (edge.includes("e")) width = Math.max(min.width, start.width + dx);
  if (edge.includes("s")) height = Math.max(min.height, start.height + dy);
  if (edge.includes("w")) {
    width = Math.max(min.width, start.width - dx);
    x = start.x + start.width - width;
  }
  if (edge.includes("n")) {
    height = Math.max(min.height, start.height - dy);
    y = start.y + start.height - height;
  }
  return { x, y, width, height };
}

/**
 * Finds a free spot for a new object to the right of `anchor`, stepping down
 * when that space is taken, so new frames never stack exactly on top of others.
 */
export function placeNear(anchor: Rect | null, size: { width: number; height: number }, others: readonly Rect[], gap = 32): Rect {
  const start = anchor ? { x: anchor.x + anchor.width + gap, y: anchor.y } : { x: 0, y: 0 };
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const candidate = { x: start.x, y: start.y + attempt * (gap + 24), ...size };
    const collides = others.some(other => candidate.x < other.x + other.width + gap / 2 && candidate.x + candidate.width + gap / 2 > other.x
      && candidate.y < other.y + other.height + gap / 2 && candidate.y + candidate.height + gap / 2 > other.y);
    if (!collides) return candidate;
  }
  return { ...start, ...size };
}

/** Which lines of a rectangle take part in snapping, per axis. */
export type SnapPart = "start" | "center" | "end";

/** A guide line in world units: vertical at `x = position` (axis "x") or horizontal at `y = position`. */
export interface Guide {
  axis: "x" | "y";
  position: number;
  from: number;
  to: number;
}

const ALL_PARTS: readonly SnapPart[] = ["start", "center", "end"];

function linesOf(rect: Rect, axis: "x" | "y"): Record<SnapPart, number> {
  const start = axis === "x" ? rect.x : rect.y;
  const size = axis === "x" ? rect.width : rect.height;
  return { start, center: start + size / 2, end: start + size };
}

// Edges line up with edges and centres with centres; an edge meeting a centre
// rarely means anything and makes guides noisy.
function compatible(a: SnapPart, b: SnapPart): boolean {
  return (a === "center") === (b === "center");
}

function snapAxis(rect: Rect, others: readonly Rect[], axis: "x" | "y", parts: readonly SnapPart[], threshold: number): number {
  const own = linesOf(rect, axis);
  let best = 0;
  let bestDistance = threshold;
  for (const other of others) {
    const theirs = linesOf(other, axis);
    for (const part of parts) {
      for (const target of ALL_PARTS) {
        if (!compatible(part, target)) continue;
        const distance = Math.abs(theirs[target] - own[part]);
        if (distance <= bestDistance) {
          bestDistance = distance;
          best = theirs[target] - own[part];
        }
      }
    }
  }
  return best;
}

function guidesFor(rect: Rect, others: readonly Rect[], axis: "x" | "y", parts: readonly SnapPart[]): Guide[] {
  const across = axis === "x" ? "y" : "x";
  const own = linesOf(rect, axis);
  const ownSpan = linesOf(rect, across);
  const byPosition = new Map<number, Guide>();
  for (const other of others) {
    const theirs = linesOf(other, axis);
    const span = linesOf(other, across);
    for (const part of parts) {
      for (const target of ALL_PARTS) {
        if (!compatible(part, target) || Math.abs(theirs[target] - own[part]) > 0.5) continue;
        const position = theirs[target];
        const existing = byPosition.get(position);
        const from = Math.min(ownSpan.start, span.start, existing?.from ?? Infinity);
        const to = Math.max(ownSpan.end, span.end, existing?.to ?? -Infinity);
        byPosition.set(position, { axis, position, from, to });
      }
    }
  }
  return [...byPosition.values()];
}

/**
 * Shift-drag alignment: the offset that lines `rect` up with the nearest
 * neighbour edge or centre within `threshold` world units on each axis, and
 * the guides to draw once it has moved there. `parts` limits which of the
 * rectangle's own lines snap, so a resize only snaps the edge being dragged.
 */
export function snapToNeighbours(
  rect: Rect,
  others: readonly Rect[],
  threshold: number,
  parts: { x: readonly SnapPart[]; y: readonly SnapPart[] } = { x: ALL_PARTS, y: ALL_PARTS },
): { dx: number; dy: number; guides: Guide[] } {
  const dx = snapAxis(rect, others, "x", parts.x, threshold);
  const dy = snapAxis(rect, others, "y", parts.y, threshold);
  const snapped = { ...rect, x: rect.x + dx, y: rect.y + dy };
  return { dx, dy, guides: [...guidesFor(snapped, others, "x", parts.x), ...guidesFor(snapped, others, "y", parts.y)] };
}

/** The parts of a rectangle a resize edge moves, for `snapToNeighbours`. */
export function resizeParts(edge: ResizeEdge): { x: SnapPart[]; y: SnapPart[] } {
  return {
    x: edge.includes("e") ? ["end"] : edge.includes("w") ? ["start"] : [],
    y: edge.includes("s") ? ["end"] : edge.includes("n") ? ["start"] : [],
  };
}

export type Alignment = "left" | "center" | "right" | "top" | "middle" | "bottom";

type Placed = { id: string } & Rect;

/** Lines the rectangles up along one edge or centre line of their combined bounds. */
export function alignRects(rects: readonly Placed[], alignment: Alignment): Array<{ id: string; x: number; y: number }> {
  if (rects.length < 2) return rects.map(({ id, x, y }) => ({ id, x, y }));
  const left = Math.min(...rects.map(rect => rect.x));
  const right = Math.max(...rects.map(rect => rect.x + rect.width));
  const top = Math.min(...rects.map(rect => rect.y));
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
  return rects.map(rect => {
    switch (alignment) {
      case "left": return { id: rect.id, x: left, y: rect.y };
      case "center": return { id: rect.id, x: Math.round((left + right - rect.width) / 2), y: rect.y };
      case "right": return { id: rect.id, x: right - rect.width, y: rect.y };
      case "top": return { id: rect.id, x: rect.x, y: top };
      case "middle": return { id: rect.id, x: rect.x, y: Math.round((top + bottom - rect.height) / 2) };
      case "bottom": return { id: rect.id, x: rect.x, y: bottom - rect.height };
    }
  });
}

/** Spaces the rectangles evenly between the outermost two, keeping their order. */
export function distributeRects(rects: readonly Placed[], axis: "x" | "y"): Array<{ id: string; x: number; y: number }> {
  const start = (rect: Rect) => (axis === "x" ? rect.x : rect.y);
  const size = (rect: Rect) => (axis === "x" ? rect.width : rect.height);
  const sorted = [...rects].sort((a, b) => start(a) - start(b));
  if (sorted.length < 3) return sorted.map(({ id, x, y }) => ({ id, x, y }));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;
  const occupied = sorted.reduce((sum, rect) => sum + size(rect), 0);
  const gap = (start(last) + size(last) - start(first) - occupied) / (sorted.length - 1);
  let cursor = start(first);
  return sorted.map(rect => {
    const position = Math.round(cursor);
    cursor += size(rect) + gap;
    return axis === "x" ? { id: rect.id, x: position, y: rect.y } : { id: rect.id, x: rect.x, y: position };
  });
}

/**
 * Arranges the rectangles into tidy rows in reading order, starting at their
 * current top-left corner, with `gap` between neighbours. `labelSpace` keeps
 * room above each row for object labels.
 */
export function tidyRects(rects: readonly Placed[], gap = 32, labelSpace = 32): Array<{ id: string; x: number; y: number }> {
  if (rects.length === 0) return [];
  const sorted = [...rects].sort((a, b) => a.y - b.y || a.x - b.x);
  const columns = Math.ceil(Math.sqrt(sorted.length));
  const left = Math.min(...sorted.map(rect => rect.x));
  let y = Math.min(...sorted.map(rect => rect.y));
  const placed: Array<{ id: string; x: number; y: number }> = [];
  for (let row = 0; row * columns < sorted.length; row += 1) {
    const items = sorted.slice(row * columns, (row + 1) * columns).sort((a, b) => a.x - b.x);
    let x = left;
    for (const rect of items) {
      placed.push({ id: rect.id, x, y });
      x += rect.width + gap;
    }
    y += Math.max(...items.map(rect => rect.height)) + gap + labelSpace;
  }
  return placed;
}

/** Objects whose centre lies inside `area`: a group's members, including nested groups and theirs. */
export function membersOf<T extends Placed>(area: Placed, objects: readonly T[]): T[] {
  return objects.filter(object => {
    if (object.id === area.id) return false;
    const cx = object.x + object.width / 2;
    const cy = object.y + object.height / 2;
    return cx >= area.x && cx <= area.x + area.width && cy >= area.y && cy <= area.y + area.height;
  });
}
