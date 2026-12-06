import { useRef } from "react";
import type { BoardObject } from "./model";

/** Newcomers past this many enter together rather than waiting their turn. */
const STAGGER_LIMIT = 8;
/** Long enough for the entrance to finish, so a re-render can't cut it short. */
const ENTER_MS = 1000;

/**
 * Objects that recently arrived on the board, with their order among the
 * newcomers. Objects coming back into view after culling are not new, so they
 * appear without an entrance.
 */
export function useEnteringObjects(objects: readonly BoardObject[]): ReadonlyMap<string, number> {
  const seen = useRef(new Set<string>());
  const arrivals = useRef(new Map<string, { index: number; until: number }>());
  const now = performance.now();
  let fresh = 0;
  for (const object of objects) {
    if (seen.current.has(object.id)) continue;
    seen.current.add(object.id);
    arrivals.current.set(object.id, { index: Math.min(fresh++, STAGGER_LIMIT), until: now + ENTER_MS });
  }
  const entering = new Map<string, number>();
  for (const [id, arrival] of arrivals.current) {
    if (arrival.until > now) entering.set(id, arrival.index);
    else arrivals.current.delete(id);
  }
  return entering;
}
