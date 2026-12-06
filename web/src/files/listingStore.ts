import { listEntries } from "../api/entries";
import { errorMessage, RequestError } from "../api/http";
import type { Entry } from "./types";

export interface Listing {
  status: "loading" | "ready" | "error";
  entries: readonly Entry[];
  /** False while later pages of a large folder are still arriving. */
  complete: boolean;
  /** True when a cached listing is shown while a fresh one loads. */
  refreshing: boolean;
  error: string | null;
  /** The server's error code, such as "not_found" or "source_unavailable". */
  errorCode: string | null;
}

const INITIAL: Listing = { status: "loading", entries: [], complete: false, refreshing: false, error: null, errorCode: null };

interface CacheEntry {
  listing: Listing;
  listeners: Set<() => void>;
  controller: AbortController | null;
}

// Frames that show the same folder share one listing. Entries stay cached so
// reopening or scrolling back to a frame is instant, then revalidate.
const cache = new Map<string, CacheEntry>();
// Notified whenever any listing changes, for views that span folders (the palette).
const globalListeners = new Set<() => void>();
let version = 0;

export function listingKey(sourceId: string, path: string): string {
  return `${sourceId}\u0000${path}`;
}

function entryFor(key: string): CacheEntry {
  let entry = cache.get(key);
  if (!entry) {
    entry = { listing: INITIAL, listeners: new Set(), controller: null };
    cache.set(key, entry);
  }
  return entry;
}

function publish(entry: CacheEntry, listing: Listing) {
  entry.listing = listing;
  entry.listeners.forEach(listener => listener());
  version += 1;
  globalListeners.forEach(listener => listener());
}

async function load(sourceId: string, path: string, entry: CacheEntry) {
  entry.controller?.abort();
  const controller = new AbortController();
  entry.controller = controller;
  const previous = entry.listing;
  publish(entry, previous.status === "ready" ? { ...previous, refreshing: true } : INITIAL);

  try {
    let entries: Entry[] = [];
    let cursor: string | null = null;
    do {
      const page = await listEntries(sourceId, path, cursor, controller.signal);
      if (controller.signal.aborted) return;
      entries = entries.concat(page.entries);
      cursor = page.nextCursor;
      // Show the first pages of a big folder immediately, unless a cached
      // listing is on screen; replacing it with a partial one would flicker.
      if (cursor && previous.status !== "ready") {
        publish(entry, { ...INITIAL, status: "ready", entries });
      }
    } while (cursor);
    publish(entry, { ...INITIAL, status: "ready", entries, complete: true });
  } catch (error) {
    if (controller.signal.aborted) return;
    publish(entry, {
      ...INITIAL,
      status: "error",
      error: errorMessage(error, "Couldn't open this folder."),
      errorCode: error instanceof RequestError ? error.code : null,
    });
  } finally {
    if (entry.controller === controller) entry.controller = null;
  }
}

export function subscribeListing(sourceId: string, path: string, listener: () => void): () => void {
  const key = listingKey(sourceId, path);
  const entry = entryFor(key);
  entry.listeners.add(listener);
  if (entry.listeners.size === 1 && !entry.controller) void load(sourceId, path, entry);
  return () => {
    entry.listeners.delete(listener);
    if (entry.listeners.size === 0) entry.controller?.abort();
  };
}

export function getListing(sourceId: string, path: string): Listing {
  return cache.get(listingKey(sourceId, path))?.listing ?? INITIAL;
}

export function refreshListing(sourceId: string, path: string): void {
  void load(sourceId, path, entryFor(listingKey(sourceId, path)));
}

/** Reloads the source's failed listings that are on screen, e.g. once the source is back online. */
export function retryFailedListings(sourceId: string): void {
  const prefix = listingKey(sourceId, "");
  for (const [key, entry] of cache) {
    if (key.startsWith(prefix) && entry.listing.status === "error" && entry.listeners.size > 0) {
      void load(sourceId, key.slice(prefix.length), entry);
    }
  }
}

/**
 * Every folder seen in loaded listings, for quick jumping without a server
 * search index. Bounded so a huge library doesn't make the palette slow.
 */
export function knownFolders(limit = 2000): Array<{ sourceId: string; entry: Entry }> {
  const folders: Array<{ sourceId: string; entry: Entry }> = [];
  for (const [key, cached] of cache) {
    const sourceId = key.slice(0, key.indexOf("\u0000"));
    for (const entry of cached.listing.entries) {
      if (entry.kind !== "directory") continue;
      folders.push({ sourceId, entry });
      if (folders.length >= limit) return folders;
    }
  }
  return folders;
}

/** Loads a folder into the cache without keeping it subscribed. */
export function prefetchListing(sourceId: string, path: string): void {
  const entry = entryFor(listingKey(sourceId, path));
  if (entry.listing.status === "loading" && !entry.controller) void load(sourceId, path, entry);
}

export function subscribeAllListings(listener: () => void): () => void {
  globalListeners.add(listener);
  return () => globalListeners.delete(listener);
}

export function listingsVersion(): number {
  return version;
}
