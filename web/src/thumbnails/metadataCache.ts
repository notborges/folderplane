import type { Entry } from "../files/types";
import { PreviewCache } from "./cache";

/** Shares metadata requests across viewers, retrying failures on the next read. */
export function createMetadataCache<T>(load: (sourceId: string, path: string) => Promise<T>, capacity = 400) {
  const cache = new PreviewCache<Promise<T>>(capacity);

  return (sourceId: string, entry: Entry): Promise<T> => {
    const key = JSON.stringify([sourceId, entry.path, entry.modifiedAt]);
    const cached = cache.get(key);
    if (cached) return cached;

    const pending = load(sourceId, entry.path);
    pending.catch(() => {
      // An evicted request may fail after a newer one has taken its place.
      if (cache.get(key) === pending) cache.delete(key);
    });
    cache.set(key, pending);
    return pending;
  };
}
