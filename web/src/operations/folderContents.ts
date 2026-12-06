import { listEntries } from "../api/entries";
import { getListing } from "../files/listingStore";
import type { Entry } from "../files/types";

async function* folderPages(sourceId: string, dir: string) {
  const signal = new AbortController().signal;
  let cursor: string | null = null;
  do {
    const page = await listEntries(sourceId, dir, cursor, signal);
    yield page.entries;
    cursor = page.nextCursor;
  } while (cursor);
}

/** Names in a folder: from a complete frame listing when available, else fetched. */
export async function namesIn(sourceId: string, dir: string): Promise<string[]> {
  const cached = getListing(sourceId, dir);
  if (cached.status === "ready" && cached.complete) return cached.entries.map(entry => entry.name);
  const names: string[] = [];
  for await (const entries of folderPages(sourceId, dir)) names.push(...entries.map(entry => entry.name));
  return names;
}

export async function entryIn(sourceId: string, dir: string, name: string): Promise<Entry | null> {
  const cached = getListing(sourceId, dir);
  const found = cached.entries.find(entry => entry.name === name);
  if (found) return found;
  try {
    for await (const entries of folderPages(sourceId, dir)) {
      const found = entries.find(entry => entry.name === name);
      if (found) return found;
    }
  } catch {
    // Conflict details are optional if another writer removed the folder.
    return null;
  }
  return null;
}
