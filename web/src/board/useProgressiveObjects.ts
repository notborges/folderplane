import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { DetailLevel } from "./model";

/** What a slot renders: the object at some level of detail, or a placeholder while it's out of view. */
export type Presence = DetailLevel | "placeholder";

/** A frame that took longer than this halves the next batch. */
const SLOW_FRAME_MS = 20;
const FIRST_BATCH = 2;
const MAX_BATCH = 8;

/**
 * Brings objects from what they show to what they should show a few at a time.
 *
 * Crossing a detail level, or zooming out over many objects, mounts viewers,
 * folder lists and thumbnails. All at once that is one long frame, and the
 * camera stalls mid-gesture. Spread over frames, the closest objects change
 * first and the camera keeps moving. Each batch grows while frames keep up and
 * halves after a slow one, so a fast machine catches up in a few frames.
 */
export function useProgressiveObjects(targets: ReadonlyMap<string, Presence>, priority: (id: string) => number): ReadonlyMap<string, Presence> {
  const [shown, setShown] = useState(targets);
  const latest = useRef({ targets, priority });
  const frame = useRef(0);
  const batch = useRef(FIRST_BATCH);
  const lastFrame = useRef(0);
  const behind = !matches(shown, targets);

  useLayoutEffect(() => {
    latest.current = { targets, priority };
  });

  useEffect(() => {
    if (!behind) {
      lastFrame.current = 0;
      batch.current = FIRST_BATCH;
      return;
    }
    if (frame.current) return;
    frame.current = requestAnimationFrame(now => {
      frame.current = 0;
      if (lastFrame.current) {
        batch.current = now - lastFrame.current > SLOW_FRAME_MS ? Math.max(1, batch.current >> 1) : Math.min(MAX_BATCH, batch.current + 1);
      }
      lastFrame.current = now;
      setShown(current => advance(current, latest.current.targets, latest.current.priority, batch.current));
    });
  });

  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  return shown;
}

function matches(shown: ReadonlyMap<string, Presence>, targets: ReadonlyMap<string, Presence>): boolean {
  if (shown.size !== targets.size) return false;
  for (const [id, presence] of targets) if (shown.get(id) !== presence) return false;
  return true;
}

/**
 * Moves up to `count` objects to their target. Objects coming into view or
 * changing detail go first, closest first; objects leaving view only after,
 * since nothing shows until they're gone. Removed objects drop at once, and
 * new ones start as placeholders.
 */
export function advance(shown: ReadonlyMap<string, Presence>, targets: ReadonlyMap<string, Presence>, priority: (id: string) => number, count: number): ReadonlyMap<string, Presence> {
  const next = new Map<string, Presence>();
  const showing: string[] = [];
  const leaving: string[] = [];
  for (const [id, target] of targets) {
    const current = shown.get(id) ?? "placeholder";
    next.set(id, current);
    if (current === target) continue;
    (target === "placeholder" ? leaving : showing).push(id);
  }
  showing.sort((a, b) => priority(a) - priority(b));
  for (const id of [...showing, ...leaving].slice(0, count)) next.set(id, targets.get(id)!);
  return matches(shown, next) ? shown : next;
}
