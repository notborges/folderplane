import { isRecord } from "../lib/guards";
import { isEntryKind, type Entry } from "../files/types";
import { getJson, invalidResponse } from "./http";

export interface EntryPage {
  path: string;
  entries: Entry[];
  nextCursor: string | null;
}

// Responses are untrusted input: rebuild each entry field by field so unknown
// properties never reach rendering code.
export function parseEntry(value: unknown): Entry {
  if (!isRecord(value)
    || typeof value.name !== "string"
    || typeof value.path !== "string"
    || !isEntryKind(value.kind)
    || typeof value.size !== "number" || !Number.isFinite(value.size)
    || typeof value.modifiedAt !== "string") {
    throw invalidResponse("folder listing");
  }
  return {
    name: value.name,
    path: value.path,
    kind: value.kind,
    size: value.size,
    modifiedAt: value.modifiedAt,
  };
}

export function parseEntryPage(value: unknown): EntryPage {
  if (!isRecord(value) || typeof value.path !== "string" || !Array.isArray(value.entries)) {
    throw invalidResponse("folder listing");
  }
  return {
    path: value.path,
    entries: value.entries.map(parseEntry),
    nextCursor: typeof value.nextCursor === "string" && value.nextCursor ? value.nextCursor : null,
  };
}

/** The server's largest page: each request has a fixed cost, so fewer, larger pages load a big folder sooner. */
const PAGE_SIZE = 5000;

export async function listEntries(sourceId: string, path: string, cursor: string | null, signal: AbortSignal, limit = PAGE_SIZE): Promise<EntryPage> {
  const query = new URLSearchParams({ path, limit: String(limit) });
  if (cursor) query.set("cursor", cursor);
  return parseEntryPage(await getJson(`/api/v1/sources/${encodeURIComponent(sourceId)}/entries?${query}`, signal));
}
