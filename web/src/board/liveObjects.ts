import { useSyncExternalStore } from "react";

/**
 * Objects that must stay mounted wherever the camera goes: a video or track
 * that's playing. Out of view or zoomed far out, the board would otherwise
 * swap them for a placeholder or a still, and stop the playback with them.
 */
let live: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function setObjectLive(id: string, isLive: boolean) {
  if (live.has(id) === isLive) return;
  const next = new Set(live);
  if (isLive) next.add(id);
  else next.delete(id);
  live = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLiveObjects(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => live);
}
